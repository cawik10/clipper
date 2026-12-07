/**
 * 📚 AUTO-PLAYLIST — LOGIKA
 * =====================================================================
 * Konfigurasi & env: src/lib/seo-config.ts (PLAYLIST_*)
 *
 * Setelah klip diupload ke YouTube, tiap klip otomatis dimasukkan ke:
 *   • playlist per VIDEO SUMBER   (PLAYLIST_MODE=source)  — "Clips: <judul sumber>"
 *   • playlist per NICHE akun     (PLAYLIST_MODE=niche)   — "<Niche> Shorts"
 *   • keduanya                    (PLAYLIST_MODE=both)
 * Playlist dibuat otomatis kalau belum ada; id-nya di-cache di tabel
 * `clip_playlists` (dibuat otomatis saat runtime) supaya klip berikutnya dari
 * sumber/niche yang sama masuk ke playlist yang sama.
 *
 * AMAN: tidak pernah melempar error — kegagalan playlist TIDAK menggagalkan
 * upload. Butuh scope `youtube.force-ssl` (user lama: /disconnect → /connect).
 */
import { google } from "googleapis";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { ClipResult } from "@/db/schema";
import { normalizeSourceUrl } from "@/lib/duplicate-filter";
import { resolveNicheLabel } from "@/lib/seo-optimizer";
import {
  getPlaylistConfig,
  PLAYLIST_REQUIRED_SCOPES,
  type PlaylistConfig,
} from "@/lib/seo-config";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── TABEL (dibuat otomatis) ─────────────────────────────────────────────
let tableReady: Promise<void> | null = null;
export function ensurePlaylistTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS clip_playlists (
          telegram_user_id text NOT NULL,
          playlist_key text NOT NULL,
          playlist_id text NOT NULL,
          title text NOT NULL,
          created_at timestamp NOT NULL DEFAULT now(),
          PRIMARY KEY (telegram_user_id, playlist_key)
        )
      `);
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

async function getCachedPlaylist(userId: string, key: string): Promise<string | null> {
  const res = await db.execute(
    sql`SELECT playlist_id FROM clip_playlists WHERE telegram_user_id = ${userId} AND playlist_key = ${key} LIMIT 1`
  );
  return (res.rows as { playlist_id?: string }[])[0]?.playlist_id ?? null;
}

async function cachePlaylist(userId: string, key: string, playlistId: string, title: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO clip_playlists (telegram_user_id, playlist_key, playlist_id, title)
    VALUES (${userId}, ${key}, ${playlistId}, ${title})
    ON CONFLICT (telegram_user_id, playlist_key)
    DO UPDATE SET playlist_id = EXCLUDED.playlist_id, title = EXCLUDED.title
  `);
}

async function forgetPlaylist(userId: string, key: string): Promise<void> {
  await db.execute(sql`DELETE FROM clip_playlists WHERE telegram_user_id = ${userId} AND playlist_key = ${key}`);
}

// ─── SCOPE ───────────────────────────────────────────────────────────────

/** null = scope tidak diketahui (token lama tanpa catatan) → coba saja. */
export function hasPlaylistScope(scope: string | null | undefined): boolean | null {
  if (!scope || !scope.trim()) return null;
  const granted = scope.split(/[\s,]+/);
  return PLAYLIST_REQUIRED_SCOPES.some((s) => granted.includes(s));
}

// ─── NAMA PLAYLIST ───────────────────────────────────────────────────────

interface PlaylistTarget {
  key: string;
  title: string;
  kind: "source" | "niche";
}

function fillTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m)).replace(/\s+/g, " ").trim();
}

export function resolvePlaylistTargets(args: {
  sourceUrl: string | null | undefined;
  sourceTitle: string | null | undefined;
  nichePrompt: string | null | undefined;
  cfg?: PlaylistConfig;
}): PlaylistTarget[] {
  const cfg = args.cfg ?? getPlaylistConfig();
  const targets: PlaylistTarget[] = [];
  const niche = resolveNicheLabel(args.nichePrompt, cfg.defaultNiche);

  if ((cfg.mode === "source" || cfg.mode === "both") && args.sourceUrl) {
    const title = fillTemplate(cfg.sourceTemplate, {
      source_title: (args.sourceTitle || "").trim() || "Video",
      niche,
    }).slice(0, 150);
    if (title) targets.push({ key: `source:${normalizeSourceUrl(args.sourceUrl)}`, title, kind: "source" });
  }
  if (cfg.mode === "niche" || cfg.mode === "both") {
    const title = fillTemplate(cfg.nicheTemplate, { niche, source_title: (args.sourceTitle || "").trim() }).slice(0, 150);
    if (title) targets.push({ key: `niche:${niche.toLowerCase()}`, title, kind: "niche" });
  }
  return targets;
}

// ─── API YOUTUBE ─────────────────────────────────────────────────────────

function errText(err: unknown): string {
  const e = err as { message?: string; errors?: { reason?: string }[]; response?: { data?: { error?: { errors?: { reason?: string }[] } } } };
  const reasons = [...(e?.errors || []), ...(e?.response?.data?.error?.errors || [])].map((r) => r.reason || "").join(" ");
  return `${err instanceof Error ? err.message : String(err)} ${reasons}`;
}

type YouTube = ReturnType<typeof google.youtube>;

async function createPlaylist(yt: YouTube, title: string, description: string, privacy: string): Promise<string> {
  const res = await yt.playlists.insert({
    part: ["snippet", "status"],
    requestBody: {
      snippet: { title, description },
      status: { privacyStatus: privacy },
    },
  });
  if (!res.data.id) throw new Error("playlist id kosong");
  return res.data.id;
}

async function addToPlaylist(yt: YouTube, playlistId: string, videoId: string): Promise<void> {
  await yt.playlistItems.insert({
    part: ["snippet"],
    requestBody: {
      snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } },
    },
  });
}

export interface PlaylistSummary {
  attempted: boolean;
  added: number;
  failed: number;
  playlists: { title: string; id: string; url: string }[];
  skippedReason?: string;
}

/**
 * Masukkan klip yang sudah diupload (punya youtubeVideoId) ke playlist.
 * Mengembalikan ringkasan + klip dengan `playlistIds` terisi.
 */
export async function addClipsToPlaylists(args: {
  userId: string;
  accessToken: string;
  refreshToken: string;
  scope?: string | null;
  uploadPrivacy: string;
  clips: ClipResult[];
  sourceUrl: string | null | undefined;
  sourceTitle: string | null | undefined;
  nichePrompt: string | null | undefined;
  onProgress?: (message: string) => Promise<void>;
}): Promise<{ clips: ClipResult[]; summary: PlaylistSummary }> {
  const cfg = getPlaylistConfig();
  const summary: PlaylistSummary = { attempted: false, added: 0, failed: 0, playlists: [] };
  const uploaded = args.clips.filter((c) => c.youtubeVideoId);

  if (!cfg.enabled) return { clips: args.clips, summary: { ...summary, skippedReason: "PLAYLIST_ENABLED=false" } };
  if (!uploaded.length) return { clips: args.clips, summary: { ...summary, skippedReason: "tidak ada klip terupload" } };

  if (hasPlaylistScope(args.scope) === false) {
    await args.onProgress?.(
      "⚠️ Auto-Playlist dilewati: izin YouTube belum mencakup playlist. Kirim /disconnect lalu /connect sekali lagi."
    );
    return { clips: args.clips, summary: { ...summary, skippedReason: "scope playlist belum diberikan" } };
  }

  const targets = resolvePlaylistTargets({
    sourceUrl: args.sourceUrl,
    sourceTitle: args.sourceTitle,
    nichePrompt: args.nichePrompt,
    cfg,
  });
  if (!targets.length) return { clips: args.clips, summary: { ...summary, skippedReason: "tidak ada target playlist" } };

  summary.attempted = true;
  const privacy = cfg.privacy === "auto" ? (["public", "unlisted", "private"].includes(args.uploadPrivacy) ? args.uploadPrivacy : "private") : cfg.privacy;

  try {
    await ensurePlaylistTable();
    const auth = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI
    );
    auth.setCredentials({ access_token: args.accessToken, refresh_token: args.refreshToken });
    const yt = google.youtube({ version: "v3", auth });

    const idsByVideo = new Map<string, string[]>();

    for (const target of targets) {
      let playlistId = await getCachedPlaylist(args.userId, target.key).catch(() => null);
      let permissionBlocked = false;

      for (const clip of uploaded) {
        const videoId = clip.youtubeVideoId as string;
        let done = false;

        for (let attempt = 0; attempt < 3 && !done && !permissionBlocked; attempt++) {
          try {
            if (!playlistId) {
              playlistId = await createPlaylist(
                yt,
                target.title,
                target.kind === "source"
                  ? `Klip pilihan dari: ${args.sourceTitle || "video sumber"}`
                  : `Kumpulan Shorts niche ${target.title}`,
                privacy
              );
              await cachePlaylist(args.userId, target.key, playlistId, target.title).catch(() => {});
              summary.playlists.push({ title: target.title, id: playlistId, url: `https://www.youtube.com/playlist?list=${playlistId}` });
              await args.onProgress?.(`📚 Playlist dibuat: ${target.title}`);
            }
            await addToPlaylist(yt, playlistId, videoId);
            summary.added++;
            const arr = idsByVideo.get(videoId) || [];
            arr.push(playlistId);
            idsByVideo.set(videoId, arr);
            done = true;
          } catch (err) {
            const text = errText(err);
            if (/playlistNotFound|notFound/i.test(text) && !/videoNotFound/i.test(text) && playlistId) {
              // Playlist yang di-cache sudah dihapus user → buat ulang
              await forgetPlaylist(args.userId, target.key).catch(() => {});
              playlistId = null;
            } else if (/duplicate|videoAlreadyInPlaylist/i.test(text)) {
              done = true;
            } else if (/insufficient|forbidden|scope|permission|unauthorized|quota/i.test(text)) {
              permissionBlocked = true;
              await args.onProgress?.(
                `⚠️ Auto-Playlist gagal (izin/kuota YouTube). Coba /disconnect lalu /connect ulang.`
              );
            } else if (attempt < 2) {
              await sleep(3000); // video baru diupload kadang belum siap (videoNotFound / processing)
            } else {
              console.error(`[playlist] Gagal menambah ${videoId} ke "${target.title}":`, text);
            }
          }
        }
        if (!done) summary.failed++;
        if (permissionBlocked) break;
      }
      if (permissionBlocked) break;
    }

    const clips = args.clips.map((c) => {
      const ids = c.youtubeVideoId ? idsByVideo.get(c.youtubeVideoId) : undefined;
      return ids?.length ? { ...c, playlistIds: ids } : c;
    });
    return { clips, summary };
  } catch (err) {
    console.error("[playlist] Auto-Playlist gagal (diabaikan):", err);
    return { clips: args.clips, summary: { ...summary, skippedReason: "error" } };
  }
}
