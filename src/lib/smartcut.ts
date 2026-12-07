/**
 * ✂️ SMART CUT — LOGIKA
 * =====================================================================
 * Konfigurasi & env: src/lib/smartcut-config.ts
 *
 *   getRealClipWords()   → kata (timestamp asli Whisper) milik klip, relatif awal klip
 *   planSmartCut()       → hitung bagian yang dibuang (jeda hening + filler)
 *   applySmartCut()      → potong & sambung via FFmpeg (trim/atrim + concat)
 *   remapWords()         → geser timestamp kata ke timeline baru (untuk subtitle)
 *
 * Aman: applySmartCut TIDAK melempar error. Gagal / tidak ada yang layak
 * dipotong → klip asli dipakai apa adanya.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import { getSmartCutConfig, type SmartCutConfig } from "@/lib/smartcut-config";
import type { TranscriptSegmentWithWords, TranscriptWord } from "@/lib/subtitle-config";

const execFileAsync = promisify(execFile);

/** Batas jumlah potongan agar filter FFmpeg tetap ringan. */
const MAX_CUTS = 40;
/** Fade audio sangat pendek di titik sambung (anti "klik"). */
const JOIN_FADE_S = 0.012;

export interface Interval {
  a: number;
  b: number;
}

export interface SmartCutPlan {
  /** Bagian yang dibuang (detik, relatif awal klip), terurut & tidak tumpang tindih. */
  deletes: Interval[];
  /** Bagian yang dipertahankan. */
  keeps: Interval[];
  /** Indeks kata (di array `words`) yang dianggap filler & dibuang. */
  removedWordIdx: Set<number>;
  savedS: number;
  silenceCuts: number;
  fillerCuts: number;
  newDuration: number;
}

// =====================================================================
// 1. KATA UNTUK SATU KLIP (hanya timestamp asli)
// =====================================================================

/**
 * Seperti getClipWords (subtitle-burner) tapi HANYA memakai timestamp kata
 * asli Whisper. Segmen tanpa kata → null (smart cut dilewati, karena
 * timestamp sintetis tidak cukup presisi untuk memotong audio).
 */
export function getRealClipWords(
  transcript: TranscriptSegmentWithWords[] | undefined,
  startTime: number,
  endTime: number
): TranscriptWord[] | null {
  if (!transcript || !transcript.length) return null;
  const clipDur = Math.max(0, endTime - startTime);
  const out: TranscriptWord[] = [];
  let sawSegment = false;

  for (const seg of transcript) {
    if (seg.end < startTime || seg.start > endTime) continue;
    sawSegment = true;
    if (!seg.words || !seg.words.length) return null;
    for (const w of seg.words) {
      const mid = (w.start + w.end) / 2;
      if (mid < startTime || mid > endTime) continue;
      const text = (w.text || "").trim();
      if (!text) continue;
      const s = Math.max(0, w.start - startTime);
      const e = Math.min(clipDur, Math.max(w.end - startTime, s + 0.05));
      out.push({ start: s, end: e, text });
    }
  }
  if (!sawSegment || !out.length) return null;
  out.sort((x, y) => x.start - y.start);
  return out;
}

// =====================================================================
// 2. DETEKSI FILLER
// =====================================================================

/** "eee" → "e", "hmm" → "hm", "ya kan" tetap. Dipakai untuk kedua sisi perbandingan. */
function collapse(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/(.)\1+/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tandai kata-kata yang termasuk filler (mendukung frasa multi-kata, mis. "ya kan"). */
export function detectFillerIndexes(words: TranscriptWord[], fillers: string[]): Set<number> {
  const result = new Set<number>();
  const phrases = fillers
    .map((f) => collapse(f).split(" ").filter(Boolean))
    .filter((p) => p.length > 0)
    .sort((x, y) => y.length - x.length); // frasa panjang dulu
  const norm = words.map((w) => collapse(w.text));

  for (let i = 0; i < words.length; i++) {
    if (result.has(i) || !norm[i]) continue;
    for (const p of phrases) {
      if (i + p.length > words.length) continue;
      let ok = true;
      for (let k = 0; k < p.length; k++) {
        if (norm[i + k] !== p[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        for (let k = 0; k < p.length; k++) result.add(i + k);
        break;
      }
    }
  }
  return result;
}

// =====================================================================
// 3. RENCANA POTONGAN
// =====================================================================

/**
 * Hitung bagian yang dibuang.
 *  - Antara dua kata yang dipertahankan: kalau ada jeda > maxSilence ATAU ada
 *    filler di antaranya → buang bagian tengahnya, sisakan `pad` di tiap sisi
 *    supaya ritme bicara tetap natural.
 *  - Jeda di awal / akhir klip dipangkas dengan cara yang sama.
 */
export function planSmartCut(
  words: TranscriptWord[],
  clipDuration: number,
  cfg: SmartCutConfig = getSmartCutConfig()
): SmartCutPlan | null {
  if (!words.length || clipDuration <= 1) return null;

  const filler = cfg.removeFillers ? detectFillerIndexes(words, cfg.fillers) : new Set<number>();
  const kept = words.map((w, i) => ({ w, i })).filter((x) => !filler.has(x.i));
  if (!kept.length) return null; // semuanya filler — jangan dibuang

  type Cut = Interval & { kind: "silence" | "filler" };
  const cuts: Cut[] = [];

  const consider = (gapStart: number, gapEnd: number, hasFiller: boolean, leading = false, trailing = false) => {
    const gap = gapEnd - gapStart;
    if (gap <= 0) return;
    if (!hasFiller && gap <= cfg.maxSilenceS) return;
    const pad = hasFiller ? cfg.fillerPadS : cfg.padS;
    const a = leading ? gapStart : gapStart + pad;
    const b = trailing ? gapEnd : gapEnd - pad;
    if (b - a < 0.08) return;
    cuts.push({ a, b, kind: hasFiller ? "filler" : "silence" });
  };

  // awal klip
  const first = kept[0];
  const leadingFiller = words.slice(0, first.i).some((_, idx) => filler.has(idx));
  consider(0, Math.max(0, first.w.start), leadingFiller, true, false);

  // antar kata
  for (let k = 1; k < kept.length; k++) {
    const prev = kept[k - 1];
    const cur = kept[k];
    let hasFiller = false;
    for (let j = prev.i + 1; j < cur.i; j++) if (filler.has(j)) hasFiller = true;
    consider(prev.w.end, cur.w.start, hasFiller);
  }

  // akhir klip
  const last = kept[kept.length - 1];
  let trailingFiller = false;
  for (let j = last.i + 1; j < words.length; j++) if (filler.has(j)) trailingFiller = true;
  consider(last.w.end, clipDuration, trailingFiller, false, true);

  if (!cuts.length) return null;

  // Batasi jumlah potongan (ambil yang terbesar) & rasio maksimum yang boleh dibuang
  let chosen = [...cuts].sort((x, y) => y.b - y.a - (x.b - x.a)).slice(0, MAX_CUTS);
  const maxRemove = clipDuration * cfg.maxCutRatio;
  let removed = 0;
  const limited: Cut[] = [];
  for (const c of chosen) {
    const len = c.b - c.a;
    if (removed + len > maxRemove) continue;
    removed += len;
    limited.push(c);
  }
  chosen = limited.sort((x, y) => x.a - y.a);
  if (!chosen.length || removed < cfg.minSavingS) return null;

  const deletes: Interval[] = chosen.map((c) => ({ a: c.a, b: Math.min(c.b, clipDuration) }));
  const keeps: Interval[] = [];
  let cursor = 0;
  for (const d of deletes) {
    if (d.a - cursor > 0.1) keeps.push({ a: cursor, b: d.a });
    cursor = Math.max(cursor, d.b);
  }
  if (clipDuration - cursor > 0.1) keeps.push({ a: cursor, b: clipDuration });
  if (!keeps.length) return null;

  const keptTotal = keeps.reduce((s, k) => s + (k.b - k.a), 0);
  // Filler hanya dianggap "dibuang" kalau tengah katanya benar-benar jatuh di bagian yang dipotong
  // (potongan bisa dibatalkan oleh batas rasio / jumlah) — supaya subtitle tetap sinkron dengan audio.
  const removedWordIdx = new Set<number>();
  filler.forEach((i) => {
    const mid = (words[i].start + words[i].end) / 2;
    if (deletes.some((d) => mid >= d.a && mid <= d.b)) removedWordIdx.add(i);
  });

  return {
    deletes,
    keeps,
    removedWordIdx,
    savedS: clipDuration - keptTotal,
    silenceCuts: chosen.filter((c) => c.kind === "silence").length,
    fillerCuts: chosen.filter((c) => c.kind === "filler").length,
    newDuration: keptTotal,
  };
}

// =====================================================================
// 4. REMAP TIMESTAMP (subtitle)
// =====================================================================

/** Waktu lama → waktu baru setelah bagian `deletes` dibuang. */
export function mapTime(t: number, deletes: Interval[]): number {
  let shift = 0;
  for (const d of deletes) {
    if (t >= d.b) shift += d.b - d.a;
    else if (t > d.a) shift += t - d.a;
    else break;
  }
  return Math.max(0, t - shift);
}

/** Remap kata ke timeline baru; filler yang dibuang tidak ikut. */
export function remapWords(
  words: TranscriptWord[],
  plan: Pick<SmartCutPlan, "deletes" | "removedWordIdx">
): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  words.forEach((w, i) => {
    if (plan.removedWordIdx.has(i)) return;
    const s = mapTime(w.start, plan.deletes);
    const e = Math.max(s + 0.05, mapTime(w.end, plan.deletes));
    out.push({ start: s, end: e, text: w.text });
  });
  return out;
}

// =====================================================================
// 5. EKSEKUSI FFMPEG
// =====================================================================

async function hasAudioStream(file: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file],
      { timeout: 15000 }
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

async function probeDuration(file: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
      { timeout: 15000 }
    );
    return parseFloat(stdout.trim()) || 0;
  } catch {
    return 0;
  }
}

export interface SmartCutResult {
  applied: boolean;
  /** File hasil (kalau applied) atau inputPath (kalau tidak). */
  outputPath: string;
  reason?: string;
  savedS?: number;
  silenceCuts?: number;
  fillerCuts?: number;
  newDuration?: number;
  /** Kata dengan timestamp baru — dipakai subtitle. Hanya ada kalau applied. */
  words?: TranscriptWord[];
}

/**
 * Potong jeda & filler dari klip yang sudah dipotong (inputPath, durasi klip).
 * `words` = kata relatif awal klip (lihat getRealClipWords).
 */
export async function applySmartCut(
  inputPath: string,
  outputPath: string,
  words: TranscriptWord[] | null
): Promise<SmartCutResult> {
  const cfg = getSmartCutConfig();
  if (!cfg.enabled) return { applied: false, outputPath: inputPath, reason: "SMARTCUT_ENABLED=false" };
  if (!words || !words.length) {
    return { applied: false, outputPath: inputPath, reason: "tidak ada timestamp per kata" };
  }
  if (!fs.existsSync(inputPath)) return { applied: false, outputPath: inputPath, reason: "input tidak ditemukan" };

  try {
    const actualDur = await probeDuration(inputPath);
    const clipDuration = actualDur > 0 ? actualDur : words[words.length - 1].end;
    const plan = planSmartCut(words, clipDuration, cfg);
    if (!plan) return { applied: false, outputPath: inputPath, reason: "tidak ada jeda/filler yang layak dipotong" };

    const audio = await hasAudioStream(inputPath);
    const parts: string[] = [];
    const labels: string[] = [];
    plan.keeps.forEach((k, i) => {
      const len = k.b - k.a;
      parts.push(
        `[0:v]trim=start=${k.a.toFixed(3)}:end=${k.b.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`
      );
      if (audio) {
        const fades: string[] = [];
        if (i > 0) fades.push(`afade=t=in:st=0:d=${JOIN_FADE_S}`);
        if (i < plan.keeps.length - 1) fades.push(`afade=t=out:st=${Math.max(0, len - JOIN_FADE_S).toFixed(3)}:d=${JOIN_FADE_S}`);
        parts.push(
          `[0:a]atrim=start=${k.a.toFixed(3)}:end=${k.b.toFixed(3)},asetpts=PTS-STARTPTS${fades.length ? "," + fades.join(",") : ""}[a${i}]`
        );
        labels.push(`[v${i}][a${i}]`);
      } else {
        labels.push(`[v${i}]`);
      }
    });
    parts.push(`${labels.join("")}concat=n=${plan.keeps.length}:v=1:a=${audio ? 1 : 0}${audio ? "[v][a]" : "[v]"}`);

    const args = [
      "-y",
      "-i", inputPath,
      "-filter_complex", parts.join(";"),
      "-map", "[v]",
      ...(audio ? ["-map", "[a]", "-c:a", "aac", "-ar", "44100", "-ac", "2"] : []),
      "-threads", "2",
      "-c:v", "libx264",
      "-crf", "23",
      "-preset", "fast",
      "-pix_fmt", "yuv420p",
      outputPath,
    ];
    await execFileAsync("ffmpeg", args, { timeout: 240000 });
    if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1024) {
      throw new Error("output smart cut tidak terbuat");
    }

    return {
      applied: true,
      outputPath,
      savedS: plan.savedS,
      silenceCuts: plan.silenceCuts,
      fillerCuts: plan.fillerCuts,
      newDuration: plan.newDuration,
      words: remapWords(words, plan),
    };
  } catch (err) {
    console.error("[smartcut] Gagal (klip dipakai apa adanya):", err instanceof Error ? err.message : err);
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch { /* ignore */ }
    return { applied: false, outputPath: inputPath, reason: "ffmpeg gagal" };
  }
}
