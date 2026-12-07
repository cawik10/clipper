/**
 * 🤖 PERINTAH TELEGRAM — BOUNDARY/LOOP, SMART CUT, SEO, PLAYLIST, DESKRIPSI (FITUR BARU!)
 * =====================================================================
 * Didaftarkan lewat satu baris di src/lib/telegram-bot.ts:
 *     registerClipFeatureCommands(bot);
 * dan CLIP_FEATURES_HELP ditambahkan ke teks /help.
 *
 *   /description                → lihat template deskripsimu + daftar placeholder
 *   /description <template>     → simpan template (boleh banyak baris)
 *   /description preview        → contoh hasil render
 *   /description reset          → kembali ke template default
 *   /seo [topik]                → status SEO; dengan topik: tes kata kunci autocomplete YouTube
 *   /smartcut                   → status & ENV Smart Cut (jeda hening + filler)
 *   /boundary  (alias /loop)    → status & ENV Boundary Cerdas + Loop Ending
 *   /playlist                   → status & ENV Auto-Playlist
 *
 * Semua pengaturan fitur berbasis ENV (Railway Variables) — perintah di sini
 * hanya menampilkan status, kecuali /description yang tersimpan per user.
 */
import type { Bot, Context } from "grammy";
import { getClipBoundaryConfig, getLoopEndingConfig } from "@/lib/clip-boundary-config";
import { getSmartCutConfig, getSmartCutWhisperPrompt } from "@/lib/smartcut-config";
import {
  DESCRIPTION_PLACEHOLDERS,
  getDefaultDescriptionTemplate,
  getDescriptionTemplateMax,
  getPlaylistConfig,
  getSeoConfig,
  isDescriptionTemplateEnabled,
} from "@/lib/seo-config";
import {
  buildFullVideoLine,
  buildFullVideoUrl,
  clearUserDescriptionTemplate,
  getUserDescriptionTemplate,
  renderTemplate,
  setUserDescriptionTemplate,
} from "@/lib/description-template";
import { previewSeoKeywords } from "@/lib/seo-optimizer";
import { getOrCreateUserSettings } from "@/lib/user-settings";

const HTML = { parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };

/** Dipakai di /help (format Markdown, sama seperti COST_HELP). */
export const CLIP_FEATURES_HELP =
  `\n\n🎯 *Boundary, Smart Cut & SEO:*\n` +
  `/boundary - Klip berakhir di akhir kalimat + seamless loop\n` +
  `/smartcut - Hapus jeda hening & filler word (eee, anu, hmm)\n` +
  `/seo <topik> - Kata kunci YouTube autocomplete untuk judul & hashtag\n` +
  `/description - Template deskripsi per akun (+ link Full video)\n` +
  `/playlist - Auto-playlist per video sumber / niche`;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function flag(on: boolean): string {
  return on ? "✅ Aktif" : "❌ Nonaktif";
}

/** Argumen setelah nama command, baris baru dipertahankan. */
function argOf(ctx: Context): string {
  const raw = ctx.message?.text ?? "";
  return raw.replace(/^\/\w+(@\w+)?[ \t]*\n?/, "").trim();
}

async function reply(ctx: Context, text: string): Promise<void> {
  await ctx.reply(text.slice(0, 4000), HTML);
}

// ─── pesan status ────────────────────────────────────────────────────────

export function buildBoundaryMessage(): string {
  const b = getClipBoundaryConfig();
  const l = getLoopEndingConfig();
  return (
    `🎯 <b>Boundary Cerdas + Loop Ending</b>\n\n` +
    `<b>Snap ke kalimat:</b> ${flag(b.snapToSentence)}\n` +
    `Klip digeser ke batas kalimat terdekat (maks. +${b.maxExtendS}s / −${b.maxShrinkS}s) — tidak terpotong di tengah kata.\n` +
    `Awal klip juga dirapikan: ${b.snapStart ? "ya" : "tidak"}\n\n` +
    `<b>Seamless loop:</b> ${flag(l.enabled)}\n` +
    `${(l.fadeS).toFixed(1)} detik terakhir di-crossfade ke frame pertama (hook awal), jadi replay Shorts terasa menyambung.\n\n` +
    `<b>Ubah lewat Railway Variables:</b>\n` +
    `• <code>CLIP_SNAP_TO_SENTENCE</code> = true / false\n` +
    `• <code>CLIP_LOOP_ENDING</code> = true / false\n` +
    `• <code>CLIP_SNAP_MAX_EXTEND_S</code> = ${b.maxExtendS} · <code>CLIP_SNAP_MAX_SHRINK_S</code> = ${b.maxShrinkS}\n` +
    `• <code>CLIP_LOOP_FADE_MS</code> = ${Math.round(l.fadeS * 1000)}\n\n` +
    `ℹ️ Seamless loop dilewati otomatis kalau intro/outro aktif.`
  );
}

export function buildSmartCutMessage(): string {
  const c = getSmartCutConfig();
  return (
    `✂️ <b>Smart Cut (Jeda &amp; Filler)</b>\n\n` +
    `Status: ${flag(c.enabled)}\n` +
    `Jeda hening &gt; <b>${Math.round(c.maxSilenceS * 1000)} ms</b> dipotong (sisa napas ${Math.round(c.padS * 1000)} ms)\n` +
    `Filler word: ${c.removeFillers ? "✅ dibuang" : "❌ dibiarkan"}\n` +
    (c.removeFillers ? `Daftar filler: <code>${esc(c.fillers.join(", "))}</code>\n` : "") +
    `Subtitle otomatis di-remap mengikuti potongan.\n` +
    `Maks. porsi dibuang: ${Math.round(c.maxCutRatio * 100)}% durasi klip.\n\n` +
    `<b>Ubah lewat Railway Variables:</b>\n` +
    `• <code>SMARTCUT_ENABLED</code> = true / false\n` +
    `• <code>SMARTCUT_MAX_SILENCE_MS</code> = ${Math.round(c.maxSilenceS * 1000)}\n` +
    `• <code>SMARTCUT_REMOVE_FILLERS</code> = true / false\n` +
    `• <code>SMARTCUT_FILLERS</code> = eee,eh,hmm,anu,ya kan\n\n` +
    `ℹ️ Whisper kadang tidak menulis filler; bot menambahkan prompt kecil ke Whisper (${getSmartCutWhisperPrompt("id") ? "aktif" : "nonaktif"}) agar lebih sering tertulis.`
  );
}

export function buildPlaylistMessage(): string {
  const p = getPlaylistConfig();
  const modeLabel = p.mode === "source" ? "per video sumber" : p.mode === "niche" ? "per niche" : "per video sumber + per niche";
  return (
    `📚 <b>Auto-Playlist</b>\n\n` +
    `Status: ${flag(p.enabled)}\n` +
    `Mode: <b>${modeLabel}</b> (<code>${p.mode}</code>)\n` +
    `Nama playlist sumber: <code>${esc(p.sourceTemplate)}</code>\n` +
    `Nama playlist niche: <code>${esc(p.nicheTemplate)}</code>\n` +
    `Privasi playlist: <code>${p.privacy}</code>\n\n` +
    `Klip yang selesai diupload otomatis masuk playlist (dibuat otomatis kalau belum ada).\n\n` +
    `<b>Ubah lewat Railway Variables:</b>\n` +
    `• <code>PLAYLIST_ENABLED</code> = true / false\n` +
    `• <code>PLAYLIST_MODE</code> = source | niche | both\n` +
    `• <code>PLAYLIST_SOURCE_TEMPLATE</code> / <code>PLAYLIST_NICHE_TEMPLATE</code>\n\n` +
    `⚠️ Butuh izin YouTube tambahan. Kalau playlist tidak terbuat: /disconnect lalu /connect sekali lagi.`
  );
}

function buildPlaceholderList(): string {
  return DESCRIPTION_PLACEHOLDERS.map((p) => `• <code>${esc(p.key)}</code> — ${esc(p.desc)}`).join("\n");
}

function buildDescriptionPreview(template: string): string {
  const sampleSource = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  return renderTemplate(template, {
    description: "Momen paling seru dari obrolan ini — simak sampai habis!",
    title: "Rahasia Sukses yang Jarang Dibahas",
    hashtags: "#shorts #sukses #motivasi #podcast #bisnis",
    keywords: "rahasia sukses, motivasi bisnis",
    full_video: buildFullVideoLine(sampleSource, 125),
    source_url: buildFullVideoUrl(sampleSource, 125),
    source_title: "Podcast Bisnis Eps. 12",
    niche: "Insight Bisnis",
    hook: "99% orang salah soal ini!",
  });
}

// ─── registrasi ──────────────────────────────────────────────────────────

export function registerClipFeatureCommands(bot: Bot<Context>): void {
  bot.command("boundary", async (ctx) => reply(ctx, buildBoundaryMessage()));
  bot.command("loop", async (ctx) => reply(ctx, buildBoundaryMessage()));
  bot.command("smartcut", async (ctx) => reply(ctx, buildSmartCutMessage()));
  bot.command("playlist", async (ctx) => reply(ctx, buildPlaylistMessage()));

  bot.command("seo", async (ctx) => {
    const topic = argOf(ctx);
    const cfg = getSeoConfig();

    if (!topic) {
      await reply(
        ctx,
        `🔎 <b>SEO Optimizer</b>\n\n` +
          `Status: ${flag(cfg.enabled)}\n` +
          `Judul: <code>${cfg.titleMode}</code> (kata kunci autocomplete ditambahkan bila belum ada, maks. ${cfg.titleMaxChars} karakter)\n` +
          `Hashtag: maks. <b>${cfg.maxHashtags}</b> per klip (wajib: ${cfg.baseHashtags.map((h) => "#" + esc(h)).join(" ") || "-"})\n\n` +
          `Kata kunci diambil dari YouTube autocomplete (tanpa API key), dipakai untuk judul, hashtag &amp; tags.\n\n` +
          `<b>Coba:</b> <code>/seo podcast bisnis</code> — lihat saran kata kunci &amp; hashtag.\n\n` +
          `<b>Ubah lewat Railway Variables:</b>\n` +
          `• <code>SEO_ENABLED</code> = true / false\n` +
          `• <code>SEO_TITLE_MODE</code> = append | off\n` +
          `• <code>SEO_MAX_HASHTAGS</code> = ${cfg.maxHashtags}\n` +
          `• <code>SEO_BASE_HASHTAGS</code> = ${esc(cfg.baseHashtags.join(","))}`
      );
      return;
    }

    const userId = ctx.from?.id?.toString();
    let lang = "id";
    if (userId) {
      try {
        lang = (await getOrCreateUserSettings(userId)).language || "id";
      } catch { /* pakai default */ }
    }
    const res = await previewSeoKeywords(topic.slice(0, 120), lang);
    if (!res.suggestions.length) {
      await reply(ctx, `⚠️ Tidak ada saran autocomplete untuk <b>${esc(res.seed)}</b> (atau YouTube tidak bisa dijangkau). Coba kata kunci lain.`);
      return;
    }
    await reply(
      ctx,
      `🔎 <b>Kata kunci untuk:</b> ${esc(res.seed)}\n\n` +
        res.suggestions.map((s, i) => `${i + 1}. ${esc(s)}`).join("\n") +
        `\n\n<b>Hashtag:</b>\n${esc(res.hashtags.join(" "))}`
    );
  });

  bot.command("description", async (ctx) => {
    const userId = ctx.from?.id?.toString();
    if (!userId) return;
    const arg = argOf(ctx);
    const max = getDescriptionTemplateMax();

    if (/^(reset|default|hapus|off)$/i.test(arg)) {
      await clearUserDescriptionTemplate(userId);
      await reply(
        ctx,
        `↩️ Template deskripsi direset ke default:\n<pre>${esc(getDefaultDescriptionTemplate())}</pre>`
      );
      return;
    }

    if (/^preview$/i.test(arg)) {
      const tpl = (await getUserDescriptionTemplate(userId)) || getDefaultDescriptionTemplate();
      await reply(ctx, `👀 <b>Preview deskripsi</b> (data contoh):\n\n${esc(buildDescriptionPreview(tpl))}`);
      return;
    }

    if (arg) {
      const saved = await setUserDescriptionTemplate(userId, arg);
      await reply(
        ctx,
        `✅ <b>Template deskripsi disimpan!</b>\n<pre>${esc(saved)}</pre>\n` +
          `Berlaku untuk klip berikutnya. Cek hasilnya dengan <code>/description preview</code>.` +
          (isDescriptionTemplateEnabled() ? "" : `\n\n⚠️ Fitur template sedang dimatikan (<code>DESCRIPTION_TEMPLATE_ENABLED=false</code>).`)
      );
      return;
    }

    const own = await getUserDescriptionTemplate(userId);
    await reply(
      ctx,
      `📝 <b>Template Deskripsi</b>\n\n` +
        `Status fitur: ${flag(isDescriptionTemplateEnabled())}\n` +
        `Template aktif (${own ? "milikmu" : "default"}):\n<pre>${esc(own || getDefaultDescriptionTemplate())}</pre>\n` +
        `<b>Placeholder:</b>\n${buildPlaceholderList()}\n\n` +
        `<b>Cara pakai:</b>\n` +
        `<code>/description {description}\n\n{full_video}\n\n{hashtags}</code>\n` +
        `• Kirim template baru setelah perintah (boleh banyak baris, maks. ${max} karakter)\n` +
        `• <code>/description preview</code> — lihat contoh hasil\n` +
        `• <code>/description reset</code> — kembali ke default\n\n` +
        `ℹ️ Link <b>Full video</b> dibuat otomatis dari URL sumber (YouTube: langsung ke menit klip itu diambil).`
    );
  });
}
