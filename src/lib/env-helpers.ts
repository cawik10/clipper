/**
 * ENV HELPERS (dipakai bersama oleh fitur Clip Boundary, Smart Cut, SEO & Playlist)
 * =====================================================================
 * Parser kecil & aman untuk membaca Railway Variables. Nilai kosong / tidak
 * valid selalu jatuh ke default, jadi salah ketik env tidak pernah membuat
 * bot error.
 */

/** true/false. Kosong → fallback. Nilai false: false|0|off|no|nonaktif. */
export function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (/^(false|0|off|no|nonaktif|tidak)$/.test(v)) return false;
  if (/^(true|1|on|yes|ya|aktif)$/.test(v)) return true;
  return fallback;
}

/** Angka (boleh desimal, koma diterima) dibatasi min..max. */
export function envNum(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = parseFloat(raw.trim().replace(",", "."));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** String bebas. Kosong → fallback. Mendukung literal "\n" sebagai baris baru. */
export function envText(name: string, fallback: string): string {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return raw.replace(/\\n/g, "\n");
}

/** Daftar dipisah koma / titik-koma / baris baru. Kosong → fallback. */
export function envList(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const items = raw
    .split(/[,;\n|]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length ? items : fallback;
}

/** Pilihan dari daftar tertutup. Nilai di luar daftar → fallback. */
export function envChoice<T extends string>(name: string, choices: readonly T[], fallback: T): T {
  const raw = (process.env[name] || "").trim().toLowerCase();
  return (choices as readonly string[]).includes(raw) ? (raw as T) : fallback;
}
