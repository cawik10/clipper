/**
 * 📝 TEMPLATE DESKRIPSI PER USER (`/description`) + LINK "FULL VIDEO"
 * =====================================================================
 * Template disimpan per akun Telegram di tabel `user_description_templates`
 * (dibuat otomatis saat runtime — tidak perlu drizzle-kit push).
 * Placeholder yang didukung: lihat DESCRIPTION_PLACEHOLDERS di
 * src/lib/seo-config.ts (mudah ditambah di sana + di `renderTemplate` ini).
 *
 * Aturan:
 *   • Template user menggantikan deskripsi bawaan. Pakai {description} kalau
 *     ingin deskripsi AI tetap ikut.
 *   • User tanpa template → DESCRIPTION_DEFAULT_TEMPLATE (env).
 *   • Baris yang hanya berisi placeholder kosong ikut hilang (tidak ada
 *     baris kosong bertumpuk).
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import {
  getDefaultDescriptionTemplate,
  getDescriptionTemplateMax,
  getFullVideoLabel,
  isFullVideoLinkEnabled,
  isFullVideoTimestampEnabled,
} from "@/lib/seo-config";

// ─── TABEL (dibuat otomatis) ─────────────────────────────────────────────
let tableReady: Promise<void> | null = null;
export function ensureDescriptionTemplateTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS user_description_templates (
          telegram_user_id text PRIMARY KEY,
          template text NOT NULL,
          updated_at timestamp NOT NULL DEFAULT now()
        )
      `);
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

// ─── CRUD ────────────────────────────────────────────────────────────────

/** Template milik user, atau null kalau belum ada. */
export async function getUserDescriptionTemplate(userId: string): Promise<string | null> {
  try {
    await ensureDescriptionTemplateTable();
    const res = await db.execute(
      sql`SELECT template FROM user_description_templates WHERE telegram_user_id = ${userId} LIMIT 1`
    );
    const row = (res.rows as { template?: string }[])[0];
    return row?.template ?? null;
  } catch (err) {
    console.error("[description] Gagal membaca template user (pakai default):", err);
    return null;
  }
}

/** Template efektif: milik user → default env. */
export async function getEffectiveDescriptionTemplate(userId: string | null | undefined): Promise<string> {
  if (userId) {
    const own = await getUserDescriptionTemplate(userId);
    if (own && own.trim()) return own;
  }
  return getDefaultDescriptionTemplate();
}

export function sanitizeTemplate(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\\n/g, "\n") // "\n" literal yang diketik user → baris baru
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim()
    .slice(0, getDescriptionTemplateMax());
}

export async function setUserDescriptionTemplate(userId: string, raw: string): Promise<string> {
  await ensureDescriptionTemplateTable();
  const template = sanitizeTemplate(raw);
  await db.execute(sql`
    INSERT INTO user_description_templates (telegram_user_id, template, updated_at)
    VALUES (${userId}, ${template}, now())
    ON CONFLICT (telegram_user_id) DO UPDATE SET template = EXCLUDED.template, updated_at = now()
  `);
  return template;
}

export async function clearUserDescriptionTemplate(userId: string): Promise<void> {
  await ensureDescriptionTemplateTable();
  await db.execute(sql`DELETE FROM user_description_templates WHERE telegram_user_id = ${userId}`);
}

// ─── LINK FULL VIDEO ─────────────────────────────────────────────────────

/**
 * Link video lengkap dari URL sumber. Untuk YouTube: link bersih (tanpa
 * parameter pelacak) + `t=<detik>` menuju momen klip diambil.
 */
export function buildFullVideoUrl(sourceUrl: string | null | undefined, startSeconds?: number): string {
  if (!sourceUrl) return "";
  try {
    const url = new URL(sourceUrl.trim());
    if (!/^https?:$/.test(url.protocol)) return "";
    const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, "");
    const isYoutube = host === "youtube.com" || host === "youtu.be" || host.endsWith(".youtube.com");

    if (isYoutube) {
      let videoId = url.searchParams.get("v");
      const parts = url.pathname.split("/").filter(Boolean);
      if (!videoId) {
        if (host === "youtu.be") videoId = parts[0] || null;
        else if (["shorts", "live", "embed"].includes(parts[0])) videoId = parts[1] || null;
      }
      if (videoId) {
        const t = startSeconds && startSeconds > 3 && isFullVideoTimestampEnabled() ? Math.floor(startSeconds) : 0;
        return `https://www.youtube.com/watch?v=${videoId}${t ? `&t=${t}s` : ""}`;
      }
    }
    return url.toString();
  } catch {
    return "";
  }
}

export function buildFullVideoLine(sourceUrl: string | null | undefined, startSeconds?: number): string {
  if (!isFullVideoLinkEnabled()) return "";
  const link = buildFullVideoUrl(sourceUrl, startSeconds);
  if (!link) return "";
  const label = getFullVideoLabel().trim();
  return label ? `${label} ${link}` : link;
}

// ─── RENDER ──────────────────────────────────────────────────────────────

export interface TemplateVars {
  description?: string;
  title?: string;
  hashtags?: string;
  keywords?: string;
  full_video?: string;
  source_url?: string;
  source_title?: string;
  niche?: string;
  hook?: string;
}

/** YouTube membatasi deskripsi 5000 byte; sisakan margin. */
const MAX_DESCRIPTION_CHARS = 4500;

export function renderTemplate(template: string, vars: TemplateVars): string {
  const lines = template.split("\n").map((line) => {
    let hadPlaceholder = false;
    const out = line.replace(/\{(\w+)\}/g, (match, key: string) => {
      if (!(key in KNOWN_KEYS)) return match; // placeholder tidak dikenal → biarkan apa adanya
      hadPlaceholder = true;
      return String((vars as Record<string, string | undefined>)[key] ?? "");
    });
    // Baris yang isinya cuma placeholder kosong → buang
    if (hadPlaceholder && out.trim() === "" && line.trim() !== "") return null;
    return out;
  });

  const joined = lines.filter((l): l is string => l !== null).join("\n");
  return joined
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_DESCRIPTION_CHARS);
}

const KNOWN_KEYS: Record<keyof TemplateVars, true> = {
  description: true,
  title: true,
  hashtags: true,
  keywords: true,
  full_video: true,
  source_url: true,
  source_title: true,
  niche: true,
  hook: true,
};
