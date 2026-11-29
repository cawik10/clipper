import fs from "fs";
import { InputFile } from "grammy";
import { bot } from "@/lib/telegram-bot";
import { processJob } from "@/lib/job-processor";
import { checkUserAccess } from "@/lib/admin-store";
import { checkAiBudget, budgetBlockedMessage } from "@/lib/cost-tracker";
import { db } from "@/db";
import { clipJobs, ClipResult, MonitoredChannelRow } from "@/db/schema";
import { eq } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { TelegramProgressTracker } from "@/lib/telegram-progress-tracker";
import {
  claimDueMonitors,
  findNewVideos,
  createJobForMonitoredVideo,
  recordMonitoredVideo,
  updateMonitoredVideoStatus,
  markMonitorChecked,
  incrementMonitorProcessedCount,
  type VideoItem,
} from "@/lib/channel-monitor";
import { isSourceGuardBlockedError } from "@/lib/source-guard";
import { getChannelMonitorPollIntervalMs, isChannelMonitorEnabled } from "@/lib/channel-monitor-config";
import { getBlacklistEnforce } from "@/lib/claim-monitor-config";
import { buildChannelTokens, findBlacklistMatch } from "@/lib/source-blacklist";

function safeMd(text: string): string {
  return (text || "").replace(/[_*[\]()~`>#+\-=|{}.!]/g, " ");
}

export interface MonitorRunResult {
  enabled: boolean;
  checked: number;
  newVideos: number;
  processed: number;
  errors: number;
  skippedBusy?: boolean;
}

const globalForMonitor = globalThis as typeof globalThis & {
  __autoclipChannelMonitorStarted?: boolean;
  __autoclipChannelMonitorTimer?: ReturnType<typeof setInterval>;
  __autoclipChannelMonitorRunning?: boolean;
};

const ACTIVE_STATUSES = [
  "pending",
  "processing",
  "downloading",
  "transcribing",
  "analyzing",
  "clipping",
  "uploading",
];

async function cleanupStaleJobs(): Promise<void> {
  try {
    let totalCleaned = 0;
    for (const status of ACTIVE_STATUSES) {
      const cleaned = await db
        .update(clipJobs)
        .set({
          status: "error",
          errorMessage: "Server restart sebelum proses klip selesai",
        })
        .where(eq(clipJobs.status, status))
        .returning({ jobId: clipJobs.jobId });
      totalCleaned += cleaned.length;
    }

    if (totalCleaned > 0) {
      console.log(`[channel-monitor] Membersihkan ${totalCleaned} job menggantung akibat restart server.`);
    }
  } catch (err) {
    console.error("[channel-monitor] Gagal membersihkan job menggantung:", err);
  }
}

async function hasActiveClipJob(): Promise<boolean> {
  for (const status of ACTIVE_STATUSES) {
    const rows = await db
      .select({ jobId: clipJobs.jobId })
      .from(clipJobs)
      .where(eq(clipJobs.status, status))
      .limit(1);
    if (rows.length > 0) return true;
  }
  return false;
}

export async function runChannelMonitorOnce(): Promise<MonitorRunResult> {
  if (!isChannelMonitorEnabled()) {
    return { enabled: false, checked: 0, newVideos: 0, processed: 0, errors: 0 };
  }

  if (globalForMonitor.__autoclipChannelMonitorRunning) {
    console.log("[channel-monitor] Siklus sebelumnya masih berjalan, melewati tick ini.");
    return { enabled: true, checked: 0, newVideos: 0, processed: 0, errors: 0, skippedBusy: true };
  }

  globalForMonitor.__autoclipChannelMonitorRunning = true;

  try {
    if (await hasActiveClipJob()) {
      console.log("[channel-monitor] Masih ada job aktif diproses, menunda pengecekan channel.");
      return { enabled: true, checked: 0, newVideos: 0, processed: 0, errors: 0, skippedBusy: true };
    }

    const dueMonitors = await claimDueMonitors();
    let newVideos = 0;
    let processed = 0;
    let errors = 0;

    for (const monitor of dueMonitors) {
      const access = await checkUserAccess(monitor.telegramUserId);
      if (!access.allowed) {
        await markMonitorChecked(
          monitor.id,
          undefined,
          access.reason === "banned" ? "User diblokir admin" : `Kuota habis (${access.used}/${access.limit})`
        ).catch(() => {});
        continue;
      }

      const budget = await checkAiBudget({ userId: monitor.telegramUserId });
      if (!budget.allowed) {
        await markMonitorChecked(monitor.id, undefined, `AI dijeda: ${budgetBlockedMessage(budget)}`.slice(0, 300)).catch(() => {});
        continue;
      }

      if (monitor.sourceType === "channel" && getBlacklistEnforce() === "block") {
        const hit = await findBlacklistMatch(
          monitor.telegramUserId,
          buildChannelTokens([monitor.externalId, monitor.title])
        ).catch(() => null);
        if (hit) {
          await markMonitorChecked(monitor.id, undefined, `Channel di-blacklist (${hit.label}) — lihat /blacklist`).catch(() => {});
          continue;
        }
      }

      try {
        const fresh = await findNewVideos(monitor);
        newVideos += fresh.length;

        const completedVideos: VideoItem[] = [];
        let interruptedByBusy = false;

        for (const video of fresh) {
          if (await hasActiveClipJob()) {
            console.log(`[channel-monitor] Job lain aktif, menunda video ${video.id} ke siklus berikutnya.`);
            interruptedByBusy = true;
            break;
          }

          try {
            await processMonitoredVideo(monitor, video);
            processed++;
            completedVideos.push(video);
          } catch (err) {
            errors++;
            completedVideos.push(video);
            console.error(`[channel-monitor] Gagal memproses video ${video.id} (monitor #${monitor.id}):`, err);
          }
        }

        if (completedVideos.length) {
          await incrementMonitorProcessedCount(monitor.id, completedVideos.length);
          await markMonitorChecked(monitor.id, completedVideos[completedVideos.length - 1]);
        } else if (!interruptedByBusy) {
          await markMonitorChecked(monitor.id);
        }

        if (interruptedByBusy) {
          break;
        }
      } catch (err) {
        errors++;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[channel-monitor] Gagal cek monitor #${monitor.id} (${monitor.title}):`, msg);
        await markMonitorChecked(monitor.id, undefined, msg).catch(() => {});
      }
    }

    return { enabled: true, checked: dueMonitors.length, newVideos, processed, errors };
  } finally {
    globalForMonitor.__autoclipChannelMonitorRunning = false;
  }
}

async function processMonitoredVideo(monitor: MonitoredChannelRow, video: VideoItem): Promise<void> {
  const jobId = uuidv4();
  await createJobForMonitoredVideo(monitor, video, jobId);
  await recordMonitoredVideo({
    monitorId: monitor.id,
    videoId: video.id,
    title: video.title,
    publishedAt: video.publishedAt,
    status: "processing",
    jobId,
  });

  const chatId = Number(monitor.telegramChatId);

  await bot.api
    .sendMessage(
      chatId,
      `📡 *Upload baru terdeteksi!*\n\n*${safeMd(monitor.title || "Channel")}*\nVideo: ${safeMd(video.title)}\n\n🤖 Auto-clip dimulai otomatis, tidak perlu kirim link manual...`,
      { parse_mode: "Markdown" }
    )
    .catch((err) => console.error("[channel-monitor] Gagal kirim notifikasi awal:", err));

  const tracker = new TelegramProgressTracker({
    api: bot.api,
    chatId,
    jobId,
    title: `📡 ${monitor.title || "Monitor"}`,
    jobLabel: `\`${video.title.slice(0, 60)}\``,
  });
  await tracker.start().catch(() => {});

  const onStatusUpdate = async (status: string, message: string, meta?: { step?: string; percent?: number }) => {
    if (status === "error") {
      await tracker.fail(message).catch(() => {});
      return;
    }
    await tracker.update(meta?.step ?? status, { detail: message, percent: meta?.percent }).catch(() => {});
  };

  try {
    await processJob(jobId, onStatusUpdate);

    const jobs = await db.select().from(clipJobs).where(eq(clipJobs.jobId, jobId));
    const job = jobs[0];

    if (job?.status === "done" && job.clips) {
      const clips = (job.clips as ClipResult[]).filter((c) => c.filePath);
      await tracker.finishSuccess(`🎬 *${clips.length} klip otomatis berhasil dibuat & diupload!*`).catch(() => {});

      for (let i = 0; i < clips.length; i++) {
        const clip = clips[i];
        try {
          if (clip.thumbnailPath && fs.existsSync(clip.thumbnailPath)) {
            await bot.api.sendPhoto(chatId, new InputFile(clip.thumbnailPath), {
              caption: `Thumbnail Klip ${i + 1}`,
            });
          }
          const caption =
            `🎬 *${safeMd(clip.title)}*\n` +
            `⭐ Viral Score: ${clip.viralScore}/10\n` +
            (clip.youtubeUrl ? `🔗 ${clip.youtubeUrl}` : "");
          await bot.api.sendVideo(chatId, new InputFile(clip.filePath!), {
            caption,
            parse_mode: "Markdown",
          });
        } catch (err) {
          console.error(`[channel-monitor] Gagal kirim klip ${i + 1}:`, err);
        }
        setTimeout(() => {
          if (clip.filePath && fs.existsSync(clip.filePath)) {
            try { fs.unlinkSync(clip.filePath); } catch {}
          }
          if (clip.thumbnailPath && fs.existsSync(clip.thumbnailPath)) {
            try { fs.unlinkSync(clip.thumbnailPath); } catch {}
          }
        }, 30000);
      }

      await updateMonitoredVideoStatus(monitor.id, video.id, "done", undefined);
    } else if (job?.status === "error") {
      const errMsg = job.errorMessage || "Terjadi kesalahan tidak diketahui";
      await tracker.finishError(safeMd(errMsg)).catch(() => {});
      await updateMonitoredVideoStatus(monitor.id, video.id, "error", errMsg);
    } else {
      await updateMonitoredVideoStatus(monitor.id, video.id, "done", undefined);
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await tracker.finishError(safeMd(errMsg)).catch(() => {});
    if (isSourceGuardBlockedError(err)) {
      await updateMonitoredVideoStatus(monitor.id, video.id, "skipped", errMsg);
      console.log(`[channel-monitor] Video ${video.id} di-skip Source Guard: ${errMsg}`);
      return;
    }
    await updateMonitoredVideoStatus(monitor.id, video.id, "error", errMsg);
    throw err;
  }
}

export function startChannelMonitorWorker(): void {
  if (!isChannelMonitorEnabled()) {
    console.log("[channel-monitor] Worker tidak dijalankan (CHANNEL_MONITOR_ENABLED=false).");
    return;
  }
  if (globalForMonitor.__autoclipChannelMonitorStarted) return;
  globalForMonitor.__autoclipChannelMonitorStarted = true;

  const intervalMs = getChannelMonitorPollIntervalMs();

  const tick = async () => {
    try {
      const result = await runChannelMonitorOnce();
      if (!result.skippedBusy && (result.checked > 0 || result.newVideos > 0)) {
        console.log(
          `[channel-monitor] Cek ${result.checked} channel/playlist — ${result.newVideos} video baru, ${result.processed} berhasil diproses, ${result.errors} error.`
        );
      }
    } catch (err) {
      console.error("[channel-monitor] Tick worker gagal:", err);
    }
  };

  setTimeout(async () => {
    await cleanupStaleJobs();
    await tick();
  }, 15_000);

  globalForMonitor.__autoclipChannelMonitorTimer = setInterval(tick, intervalMs);

  console.log(`[channel-monitor] Worker aktif — cek channel/playlist setiap ${Math.round(intervalMs / 1000)} detik.`);
}