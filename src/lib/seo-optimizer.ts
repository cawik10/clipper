/**
 * 🔎 SEO OPTIMIZER — LOGIKA
 * =====================================================================
 * Konfigurasi & env: src/lib/seo-config.ts · template deskripsi: src/lib/description-template.ts
 *
 * Alur (dipanggil job-processor.ts setelah klip selesai dipotong, SEBELUM
 * klip dikirim/diupload sehingga judul final sudah terlihat di Telegram):
 *   1. Ambil kata kunci dasar dari judul klip, tag, & judul video sumber.
 *   2. Tanya YouTube autocomplete (suggestqueries.google.com, tanpa API key)
 *      → frasa yang benar-benar dicari orang.
 *   3. JUDUL  : tambahkan frasa kunci relevan di akhir judul (kalau belum ada).
 *      HASHTAG: token topik + hashtag wajib (#shorts).
 *      TAGS   : frasa autocomplete digabung ke tags klip.
 *   4. DESKRIPSI: render template user (/description) — {description}, {hashtags},
 *      {full_video}, dst.
 *
 * AMAN: tidak pernah melempar error. Autocomplete gagal / offline → hashtag
 * tetap dibuat dari tag AI & judul, judul tidak diubah.
 */
import {
  getSeoConfig,
  isDescriptionTemplateEnabled,
  getPlaylistConfig,
  type SeoConfig,
} from "@/lib/seo-config";
import {
  buildFullVideoLine,
  buildFullVideoUrl,
  getEffectiveDescriptionTemplate,
  renderTemplate,
  type TemplateVars,
} from "@/lib/description-template";
import { NICHE_PRESETS } from "@/lib/niche-prompt";

// =====================================================================
// 1. UTIL TEKS
// =====================================================================

const STOPWORDS = new Set(
  (
    "yang dan di ke dari ini itu untuk dengan pada adalah atau saat ketika bisa akan juga tidak nggak gak ga " +
    "kamu aku saya kita mereka dia anda sangat banget kalau jika karena agar supaya sudah belum lagi masih oleh " +
    "dalam tentang para sebuah ada apa siapa bagaimana gimana kenapa mengapa nya jadi sama aja deh dong sih kok " +
    "the a an of to in on for and or is are was were be this that it with as at by you your i we they he she " +
    "how why what when from not no yes video shorts short full cara tanpa semua banyak lebih paling bikin buat"
  ).split(" ")
);

/** Pecah teks jadi token huruf/angka (unicode), lowercase. */
export function tokenize(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/#\w+/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Kata bermakna (bukan stopword, bukan angka murni, ≥3 huruf), urut kemunculan, unik. */
export function extractKeywords(text: string, max = 4): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokenize(text)) {
    if (t.length < 3 || t.length > 25 || /^\d+$/.test(t) || STOPWORDS.has(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function titleCase(s: string): string {
  return s.replace(/(^|\s)(\p{L})/gu, (_m, sp: string, ch: string) => sp + ch.toUpperCase());
}

function toHashtag(token: string): string {
  const clean = token.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return clean ? `#${clean}` : "";
}

// =====================================================================
// 2. YOUTUBE AUTOCOMPLETE
// =====================================================================

const SUGGEST_URL = "https://suggestqueries.google.com/complete/search";
const suggestCache = new Map<string, { at: number; items: string[] }>();
const CACHE_TTL_MS = 6 * 3600_000;

/**
 * Saran autocomplete YouTube untuk satu kata kunci. Gagal → []. Hasil
 * di-cache 6 jam supaya klip-klip satu job tidak membanjiri endpoint.
 */
export async function fetchYoutubeSuggestions(
  query: string,
  lang: string,
  cfg: SeoConfig = getSeoConfig()
): Promise<string[]> {
  const q = query.trim();
  if (!q) return [];
  const key = `${lang}|${cfg.region}|${q.toLowerCase()}`;
  const hit = suggestCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items;

  try {
    const params = new URLSearchParams({ client: "firefox", ds: "yt", hl: lang || "id", q });
    if (cfg.region) params.set("gl", cfg.region);
    const res = await fetch(`${SUGGEST_URL}?${params.toString()}`, {
      signal: AbortSignal.timeout(cfg.timeoutMs),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; AutoClipBot/1.0)" },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    const list = Array.isArray(data) && Array.isArray(data[1]) ? (data[1] as unknown[]) : [];
    const items = list
      .filter((x): x is string => typeof x === "string")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, cfg.maxSuggestions);
    suggestCache.set(key, { at: Date.now(), items });
    return items;
  } catch {
    return [];
  }
}

// =====================================================================
// 3. NICHE LABEL (dipakai juga oleh playlist-manager)
// =====================================================================

/** Nama niche dari niche prompt user: preset → label preset; custom → 3 kata kunci; kosong → default. */
export function resolveNicheLabel(nichePrompt: string | null | undefined, fallback: string): string {
  const p = (nichePrompt || "").trim();
  if (!p) return fallback;
  const preset = NICHE_PRESETS.find((x) => x.prompt.trim() === p);
  if (preset) return preset.label;
  const kw = extractKeywords(p.replace(/^fokus\s+ke\s+/i, ""), 3);
  return kw.length ? titleCase(kw.join(" ")) : fallback;
}

// =====================================================================
// 4. OPTIMASI METADATA KLIP
// =====================================================================

export interface SeoClip {
  title: string;
  description: string;
  tags: string[];
  startTime: number;
  hook?: string;
}

export interface SeoJobContext {
  userId?: string | null;
  sourceUrl?: string | null;
  sourceTitle?: string | null;
  language?: string | null;
  nichePrompt?: string | null;
}

export interface SeoReport {
  clips: number;
  autocomplete: boolean;
  titlesChanged: number;
  templateApplied: boolean;
}

function existingHashtags(text: string): Set<string> {
  const set = new Set<string>();
  for (const m of text.matchAll(/#[\p{L}\p{N}_]+/gu)) set.add(m[0].toLowerCase());
  return set;
}

/**
 * Optimasi judul/hashtag/tags/deskripsi. Mengubah objek klip IN-PLACE.
 */
export async function optimizeClipsMetadata(clips: SeoClip[], ctx: SeoJobContext): Promise<SeoReport> {
  const report: SeoReport = { clips: clips.length, autocomplete: false, titlesChanged: 0, templateApplied: false };
  if (!clips.length) return report;

  const cfg = getSeoConfig();
  const templateOn = isDescriptionTemplateEnabled();
  if (!cfg.enabled && !templateOn) return report;

  try {
    const lang = (ctx.language || "id").slice(0, 5);
    const sourceTitle = ctx.sourceTitle || "";
    const niche = resolveNicheLabel(ctx.nichePrompt, "");
    const template = templateOn ? await getEffectiveDescriptionTemplate(ctx.userId) : "";

    // ── 1) kumpulkan seed & ambil saran autocomplete (paralel, ber-cache) ──
    const sourceSeed = extractKeywords(sourceTitle, 3).join(" ");
    const clipSeeds = clips.map((c) => ({
      titleSeed: extractKeywords(c.title, 4).join(" "),
      tagSeed: (c.tags || []).find((t) => t && t.trim().length >= 3 && !STOPWORDS.has(t.toLowerCase())) || "",
    }));

    const allSeeds = new Set<string>();
    if (cfg.enabled) {
      if (sourceSeed) allSeeds.add(sourceSeed);
      for (const s of clipSeeds) {
        if (s.titleSeed) allSeeds.add(s.titleSeed);
        if (s.tagSeed) allSeeds.add(s.tagSeed.toLowerCase());
      }
    }
    const suggestionMap = new Map<string, string[]>();
    await Promise.all(
      [...allSeeds].map(async (seed) => {
        suggestionMap.set(seed, await fetchYoutubeSuggestions(seed, lang, cfg));
      })
    );
    report.autocomplete = [...suggestionMap.values()].some((v) => v.length > 0);

    // ── 2) proses tiap klip ────────────────────────────────────────────────
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const { titleSeed, tagSeed } = clipSeeds[i];
      const baseDescription = clip.description || "";

      const fromTitle = suggestionMap.get(titleSeed) || [];
      const fromTag = suggestionMap.get(tagSeed.toLowerCase()) || [];
      const fromSource = suggestionMap.get(sourceSeed) || [];
      const phrases = dedupe([...fromTitle, ...fromTag, ...fromSource]);

      // Token yang dianggap relevan dengan konten klip (untuk menyaring saran)
      const relevant = new Set<string>([
        ...tokenize(clip.title),
        ...tokenize(baseDescription),
        ...tokenize((clip.tags || []).join(" ")),
        ...tokenize(sourceTitle),
        ...tokenize(clip.hook || ""),
      ]);

      // — Judul —
      let keyPhrase = "";
      if (cfg.enabled) {
        keyPhrase = pickKeyPhrase([...fromTitle, ...fromSource, ...fromTag], titleSeed, relevant);
        if (cfg.titleMode === "append" && keyPhrase) {
          const newTitle = appendKeyword(clip.title, keyPhrase, cfg.titleMaxChars);
          if (newTitle !== clip.title) {
            clip.title = newTitle;
            report.titlesChanged++;
          }
        }
      }

      // — Hashtag & tags —
      const hashtags = cfg.enabled || templateOn ? buildHashtags(clip, phrases, [titleSeed, sourceSeed], cfg, baseDescription) : [];
      if (cfg.enabled) {
        // Hanya frasa yang relevan dengan isi klip (hindari tag menyesatkan, mis. nama tamu lain)
        const relevantPhrases = phrases
          .filter((p) => tokenize(p).every((t) => relevant.has(t) || STOPWORDS.has(t)))
          .slice(0, 6);
        clip.tags = mergeTags(clip.tags || [], [keyPhrase, ...relevantPhrases]);
      }

      // — Deskripsi —
      if (templateOn) {
        const vars: TemplateVars = {
          description: baseDescription,
          title: clip.title,
          hashtags: hashtags.join(" "),
          keywords: [keyPhrase, ...extractKeywords(clip.title, 3)].filter(Boolean).slice(0, 4).join(", "),
          full_video: buildFullVideoLine(ctx.sourceUrl, clip.startTime),
          source_url: buildFullVideoUrl(ctx.sourceUrl, clip.startTime),
          source_title: sourceTitle,
          niche,
          hook: clip.hook || "",
        };
        const rendered = renderTemplate(template, vars);
        if (rendered) {
          clip.description = rendered;
          report.templateApplied = true;
        }
      } else if (hashtags.length && !/#[\p{L}\p{N}_]+/u.test(baseDescription)) {
        clip.description = `${baseDescription}\n\n${hashtags.join(" ")}`.trim();
      }
    }
  } catch (err) {
    console.error("[seo] Optimasi metadata gagal (judul/deskripsi dipakai apa adanya):", err);
  }
  return report;
}

// ─── helper internal ─────────────────────────────────────────────────────

function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const it of items) {
    const k = it.toLowerCase().trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(it.trim());
  }
  return out;
}

/**
 * Pilih frasa kunci: urut sesuai popularitas autocomplete, 2–5 kata, ≤ 40
 * karakter, dan SEMUA token-nya relevan dengan konten klip (mencegah judul
 * menyesatkan, mis. nama tamu lain yang tidak ada di klip).
 */
function pickKeyPhrase(candidates: string[], seed: string, relevant: Set<string>): string {
  const seedTokens = new Set(tokenize(seed));
  for (const raw of candidates) {
    const phrase = raw.trim();
    const toks = tokenize(phrase);
    if (toks.length < 2 || toks.length > 5 || phrase.length > 40) continue;
    const meaningful = toks.filter((t) => !STOPWORDS.has(t));
    if (!meaningful.length) continue;
    const ok = toks.every((t) => relevant.has(t) || seedTokens.has(t) || STOPWORDS.has(t));
    if (ok) return phrase;
  }
  return "";
}

/** Tambah frasa di akhir judul bila belum tercakup & muat dalam batas. */
function appendKeyword(title: string, phrase: string, maxChars: number): string {
  const titleTokens = new Set(tokenize(title));
  const phraseTokens = tokenize(phrase).filter((t) => !STOPWORDS.has(t));
  if (!phraseTokens.length) return title;
  const covered = phraseTokens.filter((t) => titleTokens.has(t)).length / phraseTokens.length;
  if (covered >= 0.7) return title; // judul sudah memuat kata kunci ini

  const next = `${title.replace(/[\s|\-–—:]+$/u, "")} | ${titleCase(phrase)}`;
  return next.length <= maxChars ? next : title;
}

function buildHashtags(
  clip: SeoClip,
  phrases: string[],
  seeds: string[],
  cfg: SeoConfig,
  currentDescription: string
): string[] {
  if (cfg.maxHashtags <= 0) return [];
  const already = existingHashtags(currentDescription);

  const score = new Map<string, number>();
  const bump = (tok: string, v: number) => {
    if (tok.length < 3 || tok.length > 25 || /^\d+$/.test(tok) || STOPWORDS.has(tok)) return;
    score.set(tok, (score.get(tok) || 0) + v);
  };

  // topik utama: kata kunci seed (judul klip & video sumber) paling berbobot
  for (const s of seeds) for (const t of tokenize(s)) bump(t, 3);
  for (const t of tokenize(clip.title)) bump(t, 1.5);
  // token yang berulang di saran autocomplete (≥ 2 frasa) → topik yang memang dicari
  const freq = new Map<string, number>();
  for (const p of phrases) for (const t of new Set(tokenize(p))) freq.set(t, (freq.get(t) || 0) + 1);
  for (const [t, n] of freq) if (n >= 2) bump(t, n * 0.5);
  // fallback: tag AI
  for (const tag of clip.tags || []) for (const t of tokenize(tag)) bump(t, 0.8);

  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);

  const out: string[] = [];
  const push = (h: string) => {
    if (!h || out.includes(h) || already.has(h)) return;
    out.push(h);
  };
  for (const b of cfg.baseHashtags) push(toHashtag(b));
  for (const t of ranked) {
    if (out.length >= cfg.maxHashtags) break;
    push(toHashtag(t));
  }
  return out.slice(0, cfg.maxHashtags);
}

/** Gabungkan tags (total ≤ 450 karakter, unik, huruf kecil). */
function mergeTags(existing: string[], extra: string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const raw of [...existing, ...extra]) {
    const tag = (raw || "").replace(/^#/, "").trim();
    if (!tag || tag.length > 60) continue;
    if (out.some((x) => x.toLowerCase() === tag.toLowerCase())) continue;
    if (total + tag.length + 1 > 450) break;
    out.push(tag);
    total += tag.length + 1;
  }
  return out;
}

// =====================================================================
// 5. PREVIEW (dipakai /seo di Telegram)
// =====================================================================

export async function previewSeoKeywords(
  topic: string,
  lang: string
): Promise<{ seed: string; suggestions: string[]; hashtags: string[] }> {
  const cfg = getSeoConfig();
  const seed = extractKeywords(topic, 4).join(" ") || topic.trim();
  const suggestions = await fetchYoutubeSuggestions(seed, lang, cfg);
  const fake: SeoClip = { title: topic, description: "", tags: [], startTime: 0 };
  const hashtags = buildHashtags(fake, suggestions, [seed], cfg, "");
  return { seed, suggestions, hashtags };
}

/** Konfigurasi playlist ringkas untuk modul lain (menghindari import silang berlebih). */
export function getPlaylistNicheFallback(): string {
  return getPlaylistConfig().defaultNiche;
}
