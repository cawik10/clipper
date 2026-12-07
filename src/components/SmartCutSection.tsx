/**
 * ✂️ SMART CUT — section dashboard (FITUR BARU!)
 * Server component terpisah supaya src/app/page.tsx tidak berubah banyak.
 * Konfigurasi: src/lib/smartcut-config.ts · Logika: src/lib/smartcut.ts
 */
import { getSmartCutConfig } from "@/lib/smartcut-config";

export default function SmartCutSection() {
  const c = getSmartCutConfig();
  const silenceMs = Math.round(c.maxSilenceS * 1000);

  return (
    <section className="bg-gradient-to-br from-fuchsia-500/10 to-purple-600/10 border-2 border-fuchsia-500/40 rounded-2xl p-6 space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-fuchsia-400 flex items-center gap-2 flex-wrap">
            ✂️ Smart Cut — Hapus Jeda &amp; Filler Word
            <span className="text-xs bg-fuchsia-500/20 border border-fuchsia-500/40 text-fuchsia-300 px-2 py-0.5 rounded-full">
              Fitur Baru!
            </span>
          </h2>
          <p className="text-slate-400 text-sm mt-1">
            Dari timestamp per kata Whisper, bot memotong jeda hening &gt; {silenceMs} ms dan filler seperti
            &quot;eee&quot;, &quot;anu&quot;, &quot;hmm&quot;, &quot;ya kan&quot;. Klip lebih padat → retention naik.
            Subtitle otomatis di-remap mengikuti potongan.
          </p>
        </div>
        <span
          className={`text-xs px-3 py-1.5 rounded-full border font-semibold ${
            c.enabled ? "bg-green-500/20 border-green-500/40 text-green-400" : "bg-red-500/20 border-red-500/40 text-red-400"
          }`}
        >
          {c.enabled ? "✅ Aktif" : "❌ Nonaktif"}
        </span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
        <div className="bg-slate-900/60 rounded-xl p-3 border border-slate-700/50">
          <div className="text-xs text-slate-500">Jeda dipotong &gt;</div>
          <div className="text-fuchsia-300 font-semibold mt-1">{silenceMs} ms</div>
        </div>
        <div className="bg-slate-900/60 rounded-xl p-3 border border-slate-700/50">
          <div className="text-xs text-slate-500">Filler word</div>
          <div className="text-fuchsia-300 font-semibold mt-1">{c.removeFillers ? "dibuang" : "dibiarkan"}</div>
        </div>
        <div className="bg-slate-900/60 rounded-xl p-3 border border-slate-700/50">
          <div className="text-xs text-slate-500">Sisa napas / sisi</div>
          <div className="text-fuchsia-300 font-semibold mt-1">{Math.round(c.padS * 1000)} ms</div>
        </div>
        <div className="bg-slate-900/60 rounded-xl p-3 border border-slate-700/50">
          <div className="text-xs text-slate-500">Maks. dibuang</div>
          <div className="text-fuchsia-300 font-semibold mt-1">{Math.round(c.maxCutRatio * 100)}% klip</div>
        </div>
      </div>

      {c.removeFillers && (
        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
          <div className="text-xs text-slate-300 font-semibold mb-2">Filler yang dibuang</div>
          <div className="flex flex-wrap gap-2">
            {c.fillers.map((f) => (
              <span
                key={f}
                className="text-xs bg-fuchsia-500/15 border border-fuchsia-500/30 text-fuchsia-200 px-2 py-0.5 rounded-full"
              >
                {f}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50 space-y-2">
        <div className="text-xs text-slate-300 font-semibold">Sebelum → sesudah (ilustrasi)</div>
        <div className="flex items-center gap-1 text-[10px] text-center">
          <div className="px-2 py-2 rounded bg-slate-700/60 text-slate-200">jadi</div>
          <div className="px-3 py-2 rounded bg-red-500/30 border border-red-500/40 text-red-200 line-through">eee</div>
          <div className="px-6 py-2 rounded bg-red-500/20 border border-dashed border-red-500/40 text-red-300">jeda</div>
          <div className="px-2 py-2 rounded bg-slate-700/60 text-slate-200">rahasianya</div>
          <div className="px-3 py-2 rounded bg-red-500/30 border border-red-500/40 text-red-200 line-through">anu</div>
          <div className="px-2 py-2 rounded bg-slate-700/60 text-slate-200">adalah…</div>
        </div>
        <div className="flex items-center gap-1 text-[10px] text-center">
          <div className="px-2 py-2 rounded bg-emerald-500/30 border border-emerald-500/40 text-emerald-100">jadi</div>
          <div className="px-2 py-2 rounded bg-emerald-500/30 border border-emerald-500/40 text-emerald-100">rahasianya</div>
          <div className="px-2 py-2 rounded bg-emerald-500/30 border border-emerald-500/40 text-emerald-100">adalah…</div>
        </div>
      </div>

      <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
        <div className="text-xs text-slate-300 font-semibold mb-2">⚙️ Ubah lewat Railway → Variables</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-xs font-mono text-slate-400">
          <div>
            <span className="text-fuchsia-300">SMARTCUT_ENABLED</span>={String(c.enabled)}
          </div>
          <div>
            <span className="text-fuchsia-300">SMARTCUT_MAX_SILENCE_MS</span>={silenceMs}
          </div>
          <div>
            <span className="text-fuchsia-300">SMARTCUT_REMOVE_FILLERS</span>={String(c.removeFillers)}
          </div>
          <div>
            <span className="text-fuchsia-300">SMARTCUT_FILLERS</span>=eee,eh,hmm,anu,ya kan
          </div>
        </div>
        <p className="text-[11px] text-slate-500 mt-2">
          Whisper kadang tidak menulis filler, jadi bot memberi prompt kecil ke Whisper. Pemotongan jeda hening tetap
          bekerja walau filler tidak tertranskrip. Info di Telegram: <code className="text-slate-300">/smartcut</code>
        </p>
      </div>
    </section>
  );
}
