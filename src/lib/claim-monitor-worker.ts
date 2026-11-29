/**
 * 📡 AUTO-MONITOR CHANNEL/PLAYLIST — BACKGROUND WORKER (BARU!)
 * =====================================================================
 * Di sinilah "keajaiban" fitur ini terjadi: dipanggil berkala (lihat
 * `startChannelMonitorWorker()`, dijalankan sekali saat server boot oleh
 * src/instrumentation.ts) untuk mengecek channel/playlist yang terdaftar,
 * menemukan video baru, lalu OTOMATIS menjalankan pipeline AutoClip penuh
 * (download → transkripsi → analisis AI → potong klip → upload YouTube)
 * dan mengirim hasilnya ke Telegram user — TANPA user perlu mengirim link
 * video secara manual sama sekali.
 *
 * Sebagai jaring pengaman tambahan (misal container baru restart dan
 * worker belum lama berjalan, atau mau dipicu manual), endpoint
 * `GET /api/monitor/run` (lihat src/app/api/monitor/run/route.ts) bisa
 * dipanggil kapan saja oleh Railway Cron / external pinger untuk memaksa
 * satu siklus pengecekan — aman dipanggil bersamaan berkat `claimDueMonitors()`
 * yang atomic (lihat src/lib/channel-monitor.ts).
 */

import fs from "fs";
import { InputFile } from "grammy";
import { bot } from "@/lib/telegram-bot";
import { processJob } from "@/lib/job-processor";
import { checkUserAccess } from "@/lib/admin-store"; // 🛠️ Admin Panel: ban & kuota (BARU!)
import { checkAiBudget, budgetBlockedMessage } from "@/lib/cost-tracker"; // 💰 Cost Tracker (BARU!)
import { db } from "@/db";
import { clipJobs, ClipResult, MonitoredChannelRow } from "@/db/schema";
import { eq, notInArray } from "drizzle-orm";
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
import { isSourceGuardBlockedError } from "@/lib/source-guard"; // 🛡️ Source Guard (BARU!)
import { getChannelMonitorPollIntervalMs, isChannelMonitorEnabled } from "@/lib/channel-monitor-config";
import { getBlacklistEnforce } from "@/lib/claim-monitor-config"; // 🚨 Claim Monitor: blacklist channel (BARU!)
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

/**
 * Cek apakah masih ada job AutoClip yang sedang berjalan di database
 * (baik dari channel-monitor maupun perintah manual di Telegram).
 */
async function hasActiveClipJob(): Promise<boolean> {
  const activeJobs = await db
    .select({ jobId: clipJobs.jobId, status: clipJobs.status })
    .from(clipJobs)
    .where(notInArray(clipJobs.status, ["done", "error", "skipped"]))
    .limit(1);

  return activeJobs.length > 0;
}

/**
 * Satu siklus penuh: klaim monitor yang due → cek video baru → proses tiap
 * video baru lewat pipeline AutoClip, berurutan maksimal 1 job aktif.
 */
export async function runChannelMonitorOnce(): Promise<MonitorRunResult> {
  if (!isChannelMonitorEnabled()) {
    return { enabled: false, checked: 0, newVideos: 0, processed: 0, errors: 0 };
  }

  // 🔒 Lapis 1: Cegah tick interval atau /api/monitor/run berjalan paralel
  if (globalForMonitor.__autoclipChannelMonitorRunning) {
    console.log("[channel-monitor] Siklus sebelumnya masih berjalan, melewati tick ini.");
    return { enabled: true, checked: 0, newVideos: 0, processed: 0, errors: 0, skippedBusy: true };
  }

  globalForMonitor.__autoclipChannelMonitorRunning = true;

  try {
    // 🔒 Lapis 2: Tunda pengecekan jika masih ada job aktif di DB (misal dari user Telegram)
    if (await hasActiveClipJob()) {
      console.log("[channel-monitor] Masih ada job aktif diproses, menunda pengecekan channel.");
      return { enabled: true, checked: 0, newVideos: 0, processed: 0, errors: 0, skippedBusy: true };
    }

    const dueMonitors = await claimDueMonitors();
    let newVideos = 0;
    let processed = 0;
    let errors = 0;

    for (const monitor of dueMonitors) {
      // 🛠️ Admin Panel (BARU!) — monitor user yang diban / kuotanya habis ditunda
      const access = await checkUserAccess(monitor.telegramUserId);
      if (!access.allowed) {
        await markMonitorChecked(
          monitor.id,
          undefined,
          access.reason === "banned" ? "User diblokir admin" : `Kuota habis (${access.used}/${access.limit})`
        ).catch(() => {});
        continue;
      }

      // 💰 Cost Tracker (BARU!) — batas biaya AI harian tercapai → monitor ditunda
      const budget = await checkAiBudget({ userId: monitor.telegramUserId });
      if (!budget.allowed) {
        await markMonitorChecked(monitor.id, undefined, `AI dijeda: ${budgetBlockedMessage(budget)}`.slice(0, 300)).catch(() => {});
        continue;
      }

      // 🚨 Claim Monitor (BARU!) — channel sumber yang di-blacklist tidak dipantau lagi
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
          // 🔒 Lapis 3: Pastikan tidak ada job manual yang baru masuk sebelum mulai video berikutnya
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

/** Jalankan pipeline AutoClip penuh untuk satu video baru + kirim notifikasi real-time ke Telegram. */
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
    // 🛡️ Source Guard (BARU!) — video diblokir guard bukan error sistem: tandai
    // "skipped" (tidak dicoba ulang, tidak dihitung error). Lihat src/lib/source-guard.ts.
    if (isSourceGuardBlockedError(err)) {
      await updateMonitoredVideoStatus(monitor.id, video.id, "skipped", errMsg);
      console.log(`[channel-monitor] Video ${video.id} di-skip Source Guard: ${errMsg}`);
      return;
    }
    await updateMonitoredVideoStatus(monitor.id, video.id, "error", errMsg);
    throw err;
  }
}

// ─── IN-PROCESS BACKGROUND LOOP ──────────────────────────────────────────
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

  setTimeout(tick, 15_000);
  globalForMonitor.__autoclipChannelMonitorTimer = setInterval(tick, intervalMs);

  console.log(`[channel-monitor] Worker aktif — cek channel/playlist setiap ${Math.round(intervalMs / 1000)} detik.`);
}