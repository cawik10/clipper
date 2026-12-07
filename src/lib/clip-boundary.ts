/**
 * 🎯 BOUNDARY CERDAS + LOOP ENDING — LOGIKA
 * =====================================================================
 * Konfigurasi & env: src/lib/clip-boundary-config.ts
 *
 *  snapClipsToSentences()  → geser start/end klip ke batas kalimat (job-processor.ts)
 *  applyLoopEnding()       → crossfade detik terakhir ke frame pertama (video-processor.ts)
 *
 * Semua fungsi publik AMAN: tidak pernah melempar error. Kalau data kurang
 * (mis. transkrip tanpa timestamp per kata) klip dipakai apa adanya.
 *
 * Cara kerja snap:
 *   1. Dari transkrip Whisper dibuat daftar "akhir kalimat" bertingkat:
 *        tier 2 = kata terakhir segmen yang berakhir tanda baca (. ! ? …)
 *        tier 1 = akhir segmen tanpa tanda baca, atau jeda antar kata ≥ CLIP_SNAP_PAUSE_MS
 *   2. End klip dicari di jendela [end − SHRINK, end + EXTEND]; tier 2 diutamakan,
 *      perpanjangan sedikit lebih disukai daripada memangkas isi.
 *   3. Start klip digeser ke awal kalimat terdekat (kata setelah akhir kalimat).
 *   4. Tidak ada kandidat? Minimal batas klip tidak jatuh di tengah kata.
 */
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import {
  getClipBoundaryConfig,
  getLoopEndingConfig,
  type ClipBoundaryConfig,
} from "@/lib/clip-boundary-config";
import type { TranscriptSegmentWithWords } from "@/lib/subtitle-config";

const execFileAsync = promisify(execFile);

// =====================================================================
// 1. SNAP KE BATAS KALIMAT
// =====================================================================

interface Tok {
  start: number;
  end: number;
  /** Tier akhir kalimat setelah token ini: 0 = bukan, 1 = jeda/akhir segmen, 2 = tanda baca. */
  endTier: 0 | 1 | 2;
}

const TERMINAL = /[.!?…]+["')\]]*\s*$/;

/** Ratakan transkrip jadi token berurutan (hanya kata dengan timestamp asli). */
function buildTokens(
  transcript: TranscriptSegmentWithWords[],
  cfg: ClipBoundaryConfig
): { tokens: Tok[]; hasWords: boolean } {
  const tokens: Tok[] = [];
  let hasWords = false;
  const segs = [...transcript].sort((a, b) => a.start - b.start);

  for (const seg of segs) {
    const words = (seg.words || []).filter((w) => w.end > w.start && (w.text || "").trim());
    const terminal = TERMINAL.test(seg.text || "");
    if (words.length) {
      hasWords = true;
      words.forEach((w, i) => {
        const isLast = i === words.length - 1;
        let tier: 0 | 1 | 2 = 0;
        if (/[.!?…]+["')\]]*$/.test(w.text.trim())) tier = 2; // beberapa provider menyertakan tanda baca di kata
        else if (isLast) tier = terminal ? 2 : 1;
        else if (words[i + 1].start - w.end >= cfg.pauseS) tier = 1;
        tokens.push({ start: w.start, end: w.end, endTier: tier });
      });
    } else if (seg.end > seg.start) {
      // Segmen tanpa kata: pakai batas segmen sebagai satu "token" besar
      tokens.push({ start: seg.start, end: seg.end, endTier: terminal ? 2 : 1 });
    }
  }
  tokens.sort((a, b) => a.start - b.start);
  return { tokens, hasWords };
}

function snapEnd(
  tokens: Tok[],
  end: number,
  start: number,
  cfg: ClipBoundaryConfig,
  videoDuration: number
): number | null {
  const lo = Math.max(start + 3, end - cfg.maxShrinkS);
  const hi = end + cfg.maxExtendS;

  // Tier 2 (tanda baca) diutamakan, tapi bukan dengan mengorbankan jarak yang jauh:
  // tier 1 (jeda / akhir segmen) dikenai penalti kecil saja.
  let chosen = null as { t: number; idx: number; cost: number } | null; // `as` agar TS tidak mempersempit ke null (diisi di dalam closure)
  tokens.forEach((tk, idx) => {
    if (tk.endTier === 0) return;
    if (tk.end < lo || tk.end > hi) return;
    const delta = tk.end - end;
    const cost = (delta >= 0 ? delta : -delta * 1.3) + (tk.endTier === 2 ? 0 : 1.0);
    if (!chosen || cost < chosen.cost) chosen = { t: tk.end, idx, cost };
  });
  if (!chosen) {
    // Fallback: akhiri di batas kata terdekat (jangan memotong tengah kata)
    tokens.forEach((tk, idx) => {
      if (tk.end < lo || tk.end > hi) return;
      const cost = Math.abs(tk.end - end);
      if (!chosen || cost < chosen.cost) chosen = { t: tk.end, idx, cost };
    });
  }
  if (!chosen) return null;

  const next = tokens[chosen.idx + 1];
  let newEnd = chosen.t + cfg.endPadS;
  if (next) newEnd = Math.min(newEnd, Math.max(chosen.t, next.start - 0.03));
  if (videoDuration > 0) newEnd = Math.min(newEnd, videoDuration);
  return newEnd;
}

function snapStart(tokens: Tok[], start: number, cfg: ClipBoundaryConfig): number | null {
  // Kandidat awal kalimat: token pertama, atau token setelah akhir kalimat
  const cands: { t: number; idx: number; cost: number }[] = [];
  tokens.forEach((tk, idx) => {
    const isSentenceStart = idx === 0 || tokens[idx - 1].endTier > 0;
    if (!isSentenceStart) return;
    const delta = tk.start - start; // negatif = geser ke awal (menyertakan kalimat penuh)
    if (delta < -cfg.startWindowS || delta > cfg.startWindowS) return;
    const strong = idx === 0 || tokens[idx - 1].endTier === 2;
    const cost = (delta <= 0 ? -delta : delta * 1.3) + (strong ? 0 : 0.4);
    cands.push({ t: tk.start, idx, cost });
  });

  let chosen = null as { t: number; idx: number } | null;
  if (cands.length) {
    cands.sort((a, b) => a.cost - b.cost);
    chosen = cands[0];
  } else {
    // Tidak ada awal kalimat di dekat sini: minimal jangan mulai di tengah kata
    const inside = tokens.findIndex((tk) => tk.start < start && tk.end > start);
    if (inside >= 0) chosen = { t: tokens[inside].start, idx: inside };
  }
  if (!chosen) return null;

  let newStart = chosen.t - cfg.startPadS;
  const prev = tokens[chosen.idx - 1];
  if (prev) newStart = Math.max(newStart, Math.min(chosen.t, prev.end + 0.02));
  return Math.max(0, newStart);
}

export interface SnapClip {
  startTime: number;
  endTime: number;
  duration: number;
}

export interface SnapReport {
  snapped: number;
  total: number;
  skippedReason?: string;
}

/**
 * Geser batas tiap klip ke batas kalimat. Mengembalikan klip BARU (input tidak
 * dimutasi). `duration`, `startTime`, `endTime` diperbarui.
 */
export function snapClipsToSentences<T extends SnapClip>(
  clips: T[],
  transcript: TranscriptSegmentWithWords[] | undefined,
  videoDuration: number = 0
): { clips: T[]; report: SnapReport } {
  const cfg = getClipBoundaryConfig();
  if (!cfg.snapToSentence) {
    return { clips, report: { snapped: 0, total: clips.length, skippedReason: "CLIP_SNAP_TO_SENTENCE=false" } };
  }
  if (!transcript || !transcript.length) {
    return { clips, report: { snapped: 0, total: clips.length, skippedReason: "tidak ada transkrip" } };
  }

  try {
    const { tokens, hasWords } = buildTokens(transcript, cfg);
    if (!tokens.length) {
      return { clips, report: { snapped: 0, total: clips.length, skippedReason: "transkrip kosong" } };
    }

    let snapped = 0;
    const out = clips.map((clip) => {
      const origStart = clip.startTime;
      const origEnd = clip.endTime;
      const origDur = Math.max(0.1, origEnd - origStart);

      let newStart = origStart;
      if (cfg.snapStart && hasWords) {
        const s = snapStart(tokens, origStart, cfg);
        if (s !== null) newStart = s;
      }
      const e = snapEnd(tokens, origEnd, newStart, cfg, videoDuration);
      const newEnd = e !== null ? e : origEnd;

      const newDur = newEnd - newStart;
      // Pengaman: jangan sampai klip jadi terlalu pendek / jauh berubah
      if (newDur < 5 || newDur < origDur * 0.6 || newDur > origDur + cfg.maxExtendS + cfg.startWindowS + 1) {
        return clip;
      }
      if (Math.abs(newStart - origStart) < 0.01 && Math.abs(newEnd - origEnd) < 0.01) return clip;

      snapped++;
      return {
        ...clip,
        startTime: round3(newStart),
        endTime: round3(newEnd),
        duration: Math.round(newDur),
      };
    });
    return { clips: out, report: { snapped, total: clips.length } };
  } catch (err) {
    console.error("[clip-boundary] Snap gagal (klip dipakai apa adanya):", err);
    return { clips, report: { snapped: 0, total: clips.length, skippedReason: "error" } };
  }
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// =====================================================================
// 2. SEAMLESS LOOP ENDING
// =====================================================================

export interface LoopResult {
  applied: boolean;
  outputPath: string;
  reason?: string;
}

async function probeVideo(
  file: string
): Promise<{ width: number; height: number; fps: number; duration: number; hasAudio: boolean } | null> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file],
      { timeout: 20000 }
    );
    const info = JSON.parse(stdout) as {
      streams?: { codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string }[];
      format?: { duration?: string };
    };
    const v = info.streams?.find((s) => s.codec_type === "video");
    if (!v || !v.width || !v.height) return null;
    const [n, d] = (v.avg_frame_rate || "30/1").split("/").map(Number);
    let fps = d ? n / d : 30;
    if (!Number.isFinite(fps) || fps < 5 || fps > 120) fps = 30;
    const duration = parseFloat(info.format?.duration || v.duration || "0");
    return {
      width: v.width,
      height: v.height,
      fps,
      duration,
      hasAudio: !!info.streams?.some((s) => s.codec_type === "audio"),
    };
  } catch {
    return null;
  }
}

/**
 * Seamless loop: `fadeS` detik terakhir di-crossfade ke FRAME PERTAMA klip.
 * Frame terakhir == frame pertama, jadi saat Shorts mengulang tidak ada
 * "lompatan" yang terlihat. Durasi klip tidak berubah.
 */
export async function applyLoopEnding(inputPath: string, outputPath: string): Promise<LoopResult> {
  const cfg = getLoopEndingConfig();
  if (!cfg.enabled) return { applied: false, outputPath: inputPath, reason: "CLIP_LOOP_ENDING=false" };
  if (!fs.existsSync(inputPath)) return { applied: false, outputPath: inputPath, reason: "input tidak ditemukan" };

  const framePath = outputPath.replace(/\.[^.]+$/, "_loopframe.png");
  try {
    const info = await probeVideo(inputPath);
    if (!info || info.duration < 3) {
      return { applied: false, outputPath: inputPath, reason: "klip terlalu pendek / tidak terbaca" };
    }
    const T = info.duration;
    const D = Math.min(cfg.fadeS, T / 4);
    const fps = info.fps.toFixed(3);
    const offset = Math.max(0, T - D).toFixed(3);

    // Frame pertama sebagai gambar diam
    await execFileAsync("ffmpeg", ["-y", "-i", inputPath, "-frames:v", "1", framePath], { timeout: 30000 });
    if (!fs.existsSync(framePath)) throw new Error("frame pertama tidak terbuat");

    const vChain =
      `[0:v]format=yuv420p,setsar=1,setpts=PTS-STARTPTS,fps=${fps}[a];` +
      `[1:v]scale=${info.width}:${info.height},setsar=1,format=yuv420p,setpts=PTS-STARTPTS,fps=${fps}[b];` +
      `[a][b]xfade=transition=fade:duration=${D.toFixed(3)}:offset=${offset},format=yuv420p[v]`;
    const useAudio = info.hasAudio;
    const aChain =
      useAudio && cfg.fadeAudio
        ? `;[0:a]afade=t=out:st=${offset}:d=${D.toFixed(3)}[aout]`
        : useAudio
        ? `;[0:a]anull[aout]`
        : "";

    const args = [
      "-y",
      "-i", inputPath,
      "-loop", "1",
      "-framerate", fps,
      "-t", (D + 0.1).toFixed(3),
      "-i", framePath,
      "-filter_complex", vChain + aChain,
      "-map", "[v]",
      ...(useAudio ? ["-map", "[aout]", "-c:a", "aac", "-ar", "44100", "-ac", "2"] : []),
      "-t", T.toFixed(3),
      "-threads", "2",
      "-c:v", "libx264",
      "-crf", "23",
      "-preset", "fast",
      "-pix_fmt", "yuv420p",
      outputPath,
    ];
    await execFileAsync("ffmpeg", args, { timeout: 180000 });
    if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1024) {
      throw new Error("output loop tidak terbuat");
    }
    return { applied: true, outputPath, reason: `crossfade ${D.toFixed(2)}s ke frame pertama` };
  } catch (err) {
    console.error("[loop-ending] Gagal (klip dipakai apa adanya):", err instanceof Error ? err.message : err);
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch { /* ignore */ }
    return { applied: false, outputPath: inputPath, reason: "ffmpeg gagal" };
  } finally {
    try { if (fs.existsSync(framePath)) fs.unlinkSync(framePath); } catch { /* ignore */ }
  }
}
