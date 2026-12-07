/**
 * ✂️ SMART CUT — HAPUS JEDA HENING & FILLER WORD (FITUR BARU!)
 * =====================================================================
 * Dari timestamp per kata Whisper, bot memotong:
 *   • jeda hening lebih lama dari SMARTCUT_MAX_SILENCE_MS (default 400 ms)
 *   • kata pengisi (filler) seperti "eee", "anu", "hmm", "ya kan"
 * lalu menyambung sisanya (jump-cut) → klip lebih padat, retention naik.
 * Subtitle otomatis di-remap timestamp-nya mengikuti hasil potongan.
 *
 * Logika: src/lib/smartcut.ts · dipanggil dari video-processor.ts
 * (tepat setelah klip dipotong, sebelum zoom/subtitle/hook/watermark).
 * Tidak pernah membuat proses gagal: error/ tanpa kata → klip apa adanya.
 *
 * =====================================================================
 * CARA MENGATUR (Railway → Variables)
 * =====================================================================
 * SMARTCUT_ENABLED=true             ← nyalakan/matikan (default: true)
 * SMARTCUT_MAX_SILENCE_MS=400       ← jeda lebih lama dari ini dipotong (ms)
 * SMARTCUT_REMOVE_FILLERS=true      ← buang filler word (default: true)
 *
 * Opsional (punya default aman):
 * SMARTCUT_FILLERS=eee,eh,em,hmm,anu,ya kan   ← daftar filler (ganti total; pisah koma)
 * SMARTCUT_PAD_MS=110               ← sisa napas di tiap sisi potongan jeda (ms)
 * SMARTCUT_FILLER_PAD_MS=40         ← sisa di tiap sisi potongan filler (ms)
 * SMARTCUT_MIN_SAVING_MS=300        ← kalau total hemat < ini, klip tidak diutak-atik
 * SMARTCUT_MAX_CUT_RATIO=0.35       ← maks. porsi klip yang boleh dibuang (0.05–0.8)
 * SMARTCUT_WHISPER_PROMPT=          ← prompt Whisper agar filler ikut tertranskrip
 *                                     (isi "off" untuk mematikan)
 *
 * Catatan: Whisper kadang "membersihkan" filler dari hasil transkrip. Karena
 * itu saat SMARTCUT_REMOVE_FILLERS=true bot menambahkan prompt kecil ke
 * Whisper supaya "eee/hmm/anu" lebih sering tertulis dan bisa dipotong.
 * Pemotongan jeda hening tetap bekerja walau filler tidak tertranskrip.
 */
import { envBool, envList, envNum, envText } from "@/lib/env-helpers";
import { isSnapToSentenceEnabled } from "@/lib/clip-boundary-config";

/** ✏️ Daftar filler bawaan — ubah di sini atau lewat env SMARTCUT_FILLERS. */
export const DEFAULT_FILLERS: string[] = [
  "eee",
  "eh",
  "em",
  "emm",
  "hmm",
  "mm",
  "uh",
  "um",
  "anu",
  "ya kan",
];

/** Prompt Whisper bawaan (memancing disfluensi tertulis). */
export const DEFAULT_WHISPER_PROMPT_ID = "Eee, anu, hmm, ya kan, jadi, eh, gitu ya.";
export const DEFAULT_WHISPER_PROMPT_EN = "Umm, uh, hmm, you know, like, so, well.";

export interface SmartCutConfig {
  enabled: boolean;
  maxSilenceS: number;
  removeFillers: boolean;
  fillers: string[];
  padS: number;
  fillerPadS: number;
  minSavingS: number;
  maxCutRatio: number;
}

export function isSmartCutEnabled(): boolean {
  return envBool("SMARTCUT_ENABLED", true);
}

export function getSmartCutConfig(): SmartCutConfig {
  return {
    enabled: isSmartCutEnabled(),
    maxSilenceS: envNum("SMARTCUT_MAX_SILENCE_MS", 400, 100, 5000) / 1000,
    removeFillers: envBool("SMARTCUT_REMOVE_FILLERS", true),
    fillers: envList("SMARTCUT_FILLERS", DEFAULT_FILLERS),
    padS: envNum("SMARTCUT_PAD_MS", 110, 0, 400) / 1000,
    fillerPadS: envNum("SMARTCUT_FILLER_PAD_MS", 40, 0, 300) / 1000,
    minSavingS: envNum("SMARTCUT_MIN_SAVING_MS", 300, 0, 5000) / 1000,
    maxCutRatio: envNum("SMARTCUT_MAX_CUT_RATIO", 0.35, 0.05, 0.8),
  };
}

/** Prompt untuk Whisper, atau undefined kalau tidak perlu. */
export function getSmartCutWhisperPrompt(language: string): string | undefined {
  const cfg = getSmartCutConfig();
  if (!cfg.enabled || !cfg.removeFillers) return undefined;
  const custom = envText("SMARTCUT_WHISPER_PROMPT", "");
  if (/^(off|false|0|none)$/i.test(custom.trim())) return undefined;
  if (custom.trim()) return custom.trim().slice(0, 400);
  return language === "id" ? DEFAULT_WHISPER_PROMPT_ID : DEFAULT_WHISPER_PROMPT_EN;
}

/**
 * Apakah transkripsi perlu timestamp per kata? Ya kalau subtitle, smart cut,
 * atau snap-ke-kalimat aktif (semuanya butuh batas kata yang presisi).
 */
export function needsWordTimestamps(subtitleEnabled: boolean): boolean {
  return subtitleEnabled || isSmartCutEnabled() || isSnapToSentenceEnabled();
}
