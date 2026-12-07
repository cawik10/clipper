/**
 * 🔎 SEO OPTIMIZER, AUTO-PLAYLIST & TEMPLATE DESKRIPSI (FITUR BARU!)
 * =====================================================================
 * 1) SEO Optimizer — kata kunci dari YouTube autocomplete (tanpa API key)
 *    dipakai untuk memperkuat JUDUL, HASHTAG & TAGS tiap klip.
 * 2) Auto-Playlist — klip yang selesai diupload otomatis masuk playlist
 *    per video sumber dan/atau per niche (dibuat otomatis kalau belum ada).
 * 3) Template deskripsi per user — atur lewat Telegram `/description`.
 *    Link "Full video" otomatis dibuat dari URL sumber (YouTube: langsung
 *    ke menit klip itu diambil).
 *
 * Logika: src/lib/seo-optimizer.ts · src/lib/playlist-manager.ts ·
 *         src/lib/description-template.ts
 *
 * =====================================================================
 * CARA MENGATUR (Railway → Variables)
 * =====================================================================
 * -- SEO --
 * SEO_ENABLED=true                  ← autocomplete → judul/hashtag/tags (default: true)
 * SEO_TITLE_MODE=append             ← append | off  (append = tambah kata kunci di akhir judul bila belum ada)
 * SEO_TITLE_MAX_CHARS=95            ← batas panjang judul (YouTube maks. 100)
 * SEO_MAX_HASHTAGS=5                ← jumlah hashtag per klip (0 = tanpa hashtag)
 * SEO_BASE_HASHTAGS=shorts          ← hashtag wajib, pisah koma (kosongkan = tanpa)
 * SEO_MAX_SUGGESTIONS=8             ← jumlah saran autocomplete per kata kunci dasar
 * SEO_REGION=                       ← kode negara autocomplete (mis. id, us). Kosong = otomatis
 * SEO_TIMEOUT_MS=4000               ← timeout request autocomplete
 *
 * -- DESKRIPSI --
 * DESCRIPTION_TEMPLATE_ENABLED=true ← pakai template deskripsi (default: true)
 * DESCRIPTION_DEFAULT_TEMPLATE="{description}\n\n{full_video}\n\n{hashtags}"
 *                                   ← template untuk user yang belum set /description
 * DESCRIPTION_TEMPLATE_MAX=1500     ← batas panjang template yang boleh disimpan user
 * SEO_FULL_VIDEO_LINK=true          ← isi {full_video} dari URL sumber
 * SEO_FULL_VIDEO_LABEL="▶️ Full video:"
 * SEO_FULL_VIDEO_TIMESTAMP=true     ← link YouTube diberi &t= menit klip
 *
 * -- PLAYLIST --
 * PLAYLIST_ENABLED=true             ← auto-playlist setelah upload (default: true)
 * PLAYLIST_MODE=source              ← source | niche | both
 * PLAYLIST_SOURCE_TEMPLATE="Clips: {source_title}"
 * PLAYLIST_NICHE_TEMPLATE="{niche} Shorts"
 * PLAYLIST_DEFAULT_NICHE=Highlights ← nama niche bila user tidak punya /niche
 * PLAYLIST_PRIVACY=auto             ← auto (ikut privasi upload) | public | unlisted | private
 * PLAYLIST_REQUEST_SCOPE=true       ← minta izin playlist (youtube.force-ssl) saat /connect
 *
 * ⚠️ Auto-Playlist butuh izin YouTube tambahan. User yang sudah /connect
 * sebelum fitur ini harus /disconnect lalu /connect lagi sekali.
 */
import { envBool, envChoice, envNum, envText, envList } from "@/lib/env-helpers";

// ─── SEO ─────────────────────────────────────────────────────────────────
export const SEO_TITLE_MODES = ["append", "off"] as const;
export type SeoTitleMode = (typeof SEO_TITLE_MODES)[number];

export interface SeoConfig {
  enabled: boolean;
  titleMode: SeoTitleMode;
  titleMaxChars: number;
  maxHashtags: number;
  baseHashtags: string[];
  maxSuggestions: number;
  region: string;
  timeoutMs: number;
}

export function isSeoEnabled(): boolean {
  return envBool("SEO_ENABLED", true);
}

export function getSeoConfig(): SeoConfig {
  return {
    enabled: isSeoEnabled(),
    titleMode: envChoice("SEO_TITLE_MODE", SEO_TITLE_MODES, "append"),
    titleMaxChars: envNum("SEO_TITLE_MAX_CHARS", 95, 30, 100),
    maxHashtags: Math.round(envNum("SEO_MAX_HASHTAGS", 5, 0, 15)),
    baseHashtags: envList("SEO_BASE_HASHTAGS", ["shorts"]).map((h) => h.replace(/^#/, "")),
    maxSuggestions: Math.round(envNum("SEO_MAX_SUGGESTIONS", 8, 1, 15)),
    region: (process.env.SEO_REGION || "").trim().toLowerCase().slice(0, 5),
    timeoutMs: Math.round(envNum("SEO_TIMEOUT_MS", 4000, 500, 15000)),
  };
}

// ─── DESKRIPSI ───────────────────────────────────────────────────────────

/** ✏️ Placeholder yang didukung template deskripsi (juga tampil di /description & dashboard). */
export const DESCRIPTION_PLACEHOLDERS: { key: string; desc: string }[] = [
  { key: "{description}", desc: "deskripsi singkat hasil AI" },
  { key: "{title}", desc: "judul klip" },
  { key: "{hashtags}", desc: "hashtag hasil SEO (#shorts #topik …)" },
  { key: "{keywords}", desc: "kata kunci utama (teks biasa)" },
  { key: "{full_video}", desc: "link video lengkap dari URL sumber" },
  { key: "{source_url}", desc: "URL sumber apa adanya" },
  { key: "{source_title}", desc: "judul video sumber" },
  { key: "{niche}", desc: "niche akun (dari /niche)" },
  { key: "{hook}", desc: "teks hook klip" },
];

export const DEFAULT_DESCRIPTION_TEMPLATE_FALLBACK = "{description}\n\n{full_video}\n\n{hashtags}";

export function isDescriptionTemplateEnabled(): boolean {
  return envBool("DESCRIPTION_TEMPLATE_ENABLED", true);
}

export function getDefaultDescriptionTemplate(): string {
  return envText("DESCRIPTION_DEFAULT_TEMPLATE", DEFAULT_DESCRIPTION_TEMPLATE_FALLBACK);
}

export function getDescriptionTemplateMax(): number {
  return Math.round(envNum("DESCRIPTION_TEMPLATE_MAX", 1500, 100, 4000));
}

export function isFullVideoLinkEnabled(): boolean {
  return envBool("SEO_FULL_VIDEO_LINK", true);
}

export function getFullVideoLabel(): string {
  return envText("SEO_FULL_VIDEO_LABEL", "▶️ Full video:");
}

export function isFullVideoTimestampEnabled(): boolean {
  return envBool("SEO_FULL_VIDEO_TIMESTAMP", true);
}

// ─── PLAYLIST ────────────────────────────────────────────────────────────
export const PLAYLIST_MODES = ["source", "niche", "both"] as const;
export type PlaylistMode = (typeof PLAYLIST_MODES)[number];
export const PLAYLIST_PRIVACIES = ["auto", "public", "unlisted", "private"] as const;
export type PlaylistPrivacy = (typeof PLAYLIST_PRIVACIES)[number];

/** Scope YouTube yang dibutuhkan untuk membuat playlist & menambah video. */
export const PLAYLIST_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";
export const PLAYLIST_REQUIRED_SCOPES = [
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/youtube",
];

export interface PlaylistConfig {
  enabled: boolean;
  mode: PlaylistMode;
  sourceTemplate: string;
  nicheTemplate: string;
  defaultNiche: string;
  privacy: PlaylistPrivacy;
}

export function isPlaylistEnabled(): boolean {
  return envBool("PLAYLIST_ENABLED", true);
}

export function getPlaylistConfig(): PlaylistConfig {
  return {
    enabled: isPlaylistEnabled(),
    mode: envChoice("PLAYLIST_MODE", PLAYLIST_MODES, "source"),
    sourceTemplate: envText("PLAYLIST_SOURCE_TEMPLATE", "Clips: {source_title}"),
    nicheTemplate: envText("PLAYLIST_NICHE_TEMPLATE", "{niche} Shorts"),
    defaultNiche: envText("PLAYLIST_DEFAULT_NICHE", "Highlights"),
    privacy: envChoice("PLAYLIST_PRIVACY", PLAYLIST_PRIVACIES, "auto"),
  };
}

/** Minta scope `youtube.force-ssl` saat /connect (hanya kalau fitur menyala). */
export function shouldRequestPlaylistScope(): boolean {
  return isPlaylistEnabled() && envBool("PLAYLIST_REQUEST_SCOPE", true);
}
