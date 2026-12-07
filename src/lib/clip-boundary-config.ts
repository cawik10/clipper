/**
 * 🎯 BOUNDARY CERDAS + LOOP ENDING (FITUR BARU!)
 * =====================================================================
 * 1) Snap ke kalimat — batas awal/akhir klip dari AI digeser ke batas
 *    kalimat terdekat (berdasarkan timestamp per kata Whisper), jadi klip
 *    tidak pernah berakhir di tengah kata / tengah kalimat.
 * 2) Seamless loop — detik terakhir klip di-crossfade ke frame pertama
 *    (hook awal). Saat Shorts otomatis mengulang, penonton tidak sadar
 *    video sudah mulai lagi → loop/replay rate naik.
 *
 * Logika: src/lib/clip-boundary.ts · dipanggil dari job-processor.ts
 * (snap) dan video-processor.ts (loop).
 *
 * =====================================================================
 * CARA MENGATUR (Railway → Variables)
 * =====================================================================
 * CLIP_SNAP_TO_SENTENCE=true          ← klip berakhir di akhir kalimat (default: true)
 * CLIP_LOOP_ENDING=false              ← seamless loop (default: false)
 *
 * Opsional (punya default aman):
 * CLIP_SNAP_START_TO_SENTENCE=true    ← awal klip juga di awal kalimat (default: true)
 * CLIP_SNAP_MAX_EXTEND_S=4            ← maks. perpanjang klip untuk menutup kalimat (detik)
 * CLIP_SNAP_MAX_SHRINK_S=5            ← maks. pangkas klip ke akhir kalimat sebelumnya (detik)
 * CLIP_SNAP_START_WINDOW_S=3          ← jangkauan geser awal klip (detik, ke depan/belakang)
 * CLIP_SNAP_END_PAD_MS=180            ← napas setelah kata terakhir (ms)
 * CLIP_SNAP_START_PAD_MS=120          ← napas sebelum kata pertama (ms)
 * CLIP_SNAP_PAUSE_MS=350              ← jeda antar kata ≥ ini dianggap batas kalimat bila tanda baca tidak ada
 * CLIP_LOOP_FADE_MS=500               ← lama crossfade akhir → awal (ms, 200–1500)
 * CLIP_LOOP_FADE_AUDIO=true           ← audio ikut di-fade-out di ujung klip
 */
import { envBool, envNum } from "@/lib/env-helpers";

export interface ClipBoundaryConfig {
  snapToSentence: boolean;
  snapStart: boolean;
  maxExtendS: number;
  maxShrinkS: number;
  startWindowS: number;
  endPadS: number;
  startPadS: number;
  pauseS: number;
}

export interface LoopEndingConfig {
  enabled: boolean;
  fadeS: number;
  fadeAudio: boolean;
}

export function isSnapToSentenceEnabled(): boolean {
  return envBool("CLIP_SNAP_TO_SENTENCE", true);
}

export function isLoopEndingEnabled(): boolean {
  return envBool("CLIP_LOOP_ENDING", false);
}

export function getClipBoundaryConfig(): ClipBoundaryConfig {
  return {
    snapToSentence: isSnapToSentenceEnabled(),
    snapStart: envBool("CLIP_SNAP_START_TO_SENTENCE", true),
    maxExtendS: envNum("CLIP_SNAP_MAX_EXTEND_S", 4, 0, 15),
    maxShrinkS: envNum("CLIP_SNAP_MAX_SHRINK_S", 5, 0, 15),
    startWindowS: envNum("CLIP_SNAP_START_WINDOW_S", 3, 0, 10),
    endPadS: envNum("CLIP_SNAP_END_PAD_MS", 180, 0, 1000) / 1000,
    startPadS: envNum("CLIP_SNAP_START_PAD_MS", 120, 0, 1000) / 1000,
    pauseS: envNum("CLIP_SNAP_PAUSE_MS", 350, 100, 2000) / 1000,
  };
}

export function getLoopEndingConfig(): LoopEndingConfig {
  return {
    enabled: isLoopEndingEnabled(),
    fadeS: envNum("CLIP_LOOP_FADE_MS", 500, 200, 1500) / 1000,
    fadeAudio: envBool("CLIP_LOOP_FADE_AUDIO", true),
  };
}
