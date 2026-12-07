/**
 * 🎯 BOUNDARY CERDAS + LOOP ENDING — section dashboard (FITUR BARU!)
 * Server component terpisah supaya src/app/page.tsx tidak berubah banyak.
 * Konfigurasi: src/lib/clip-boundary-config.ts · Logika: src/lib/clip-boundary.ts
 */
import { getClipBoundaryConfig, getLoopEndingConfig } from "@/lib/clip-boundary-config";

function Badge({ on }: { on: boolean }) {
  return (
    <span
      className={`text-xs px-3 py-1.5 rounded-full border font-semibold ${
        on ? "bg-green-500/20 border-green-500/40 text-green-400" : "bg-red-500/20 border-red-500/40 text-red-400"
      }`}
    >
      {on ? "✅ Aktif" : "❌ Nonaktif"}
    </span>
  );
}

export default function ClipBoundarySection() {
  const b = getClipBoundaryConfig();
  const l = getLoopEndingConfig();

  return (
    <section className="bg-gradient-to-br from-emerald-500/10 to-teal-600/10 border-2 border-emerald-500/40 rounded-2xl p-6 space-y-5">
      <div>
        <h2 className="text-xl font-bold text-emerald-400 flex items-center gap-2 flex-wrap">
          🎯 Boundary Cerdas + Loop Ending
          <span className="text-xs bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 px-2 py-0.5 rounded-full">
            Fitur Baru!
          </span>
        </h2>
        <p className="text-slate-400 text-sm mt-1">
          Klip selalu berakhir di akhir kalimat (tidak terpotong tengah kata) dan bisa di-loop mulus ke hook awal supaya
          penonton menonton ulang tanpa sadar.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-emerald-300">✂️ Snap ke Akhir Kalimat</h3>
            <Badge on={b.snapToSentence} />
          </div>
          <p className="text-xs text-slate-400">
            Batas klip dari AI digeser ke batas kalimat terdekat memakai timestamp per kata Whisper. Perpanjangan
            sedikit lebih diutamakan daripada memangkas isi.
          </p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-slate-950/60 rounded-lg p-2 border border-slate-700/50">
              <div className="text-[10px] text-slate-500">Maks. perpanjang</div>
              <div className="text-emerald-300 font-semibold">+{b.maxExtendS}s</div>
            </div>
            <div className="bg-slate-950/60 rounded-lg p-2 border border-slate-700/50">
              <div className="text-[10px] text-slate-500">Maks. pangkas</div>
              <div className="text-emerald-300 font-semibold">−{b.maxShrinkS}s</div>
            </div>
            <div className="bg-slate-950/60 rounded-lg p-2 border border-slate-700/50">
              <div className="text-[10px] text-slate-500">Awal kalimat</div>
              <div className="text-emerald-300 font-semibold">{b.snapStart ? "ya" : "tidak"}</div>
            </div>
          </div>
          <div className="text-xs font-mono bg-slate-950/70 border border-slate-700/50 rounded-lg p-2 text-slate-300">
            <div className="text-red-400">✗ …dan itu yang bikin bisnis kamu jad|</div>
            <div className="text-emerald-400">✓ …dan itu yang bikin bisnis kamu jadi besar.</div>
          </div>
        </div>

        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-emerald-300">🔁 Seamless Loop Ending</h3>
            <Badge on={l.enabled} />
          </div>
          <p className="text-xs text-slate-400">
            {l.fadeS.toFixed(1)} detik terakhir di-crossfade ke frame pertama (hook awal). Saat Shorts mengulang, tidak
            ada &quot;lompatan&quot; — loop/replay rate naik. Dilewati otomatis kalau intro/outro aktif.
          </p>
          <div className="flex items-center gap-1 h-8">
            <div className="flex-1 h-full rounded-l-lg bg-emerald-500/30 border border-emerald-500/40 flex items-center justify-center text-[10px] text-emerald-200">
              klip
            </div>
            <div className="w-16 h-full bg-gradient-to-r from-emerald-500/30 to-amber-400/40 border border-amber-400/40 flex items-center justify-center text-[10px] text-amber-100">
              fade
            </div>
            <div className="w-6 h-full rounded-r-lg bg-amber-400/40 border border-amber-400/40 flex items-center justify-center text-[10px] text-amber-100">
              ↺
            </div>
          </div>
          <div className="text-[10px] text-slate-500">Audio fade-out: {l.fadeAudio ? "ya" : "tidak"}</div>
        </div>
      </div>

      <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
        <div className="text-xs text-slate-300 font-semibold mb-2">⚙️ Ubah lewat Railway → Variables</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-xs font-mono text-slate-400">
          <div>
            <span className="text-emerald-300">CLIP_SNAP_TO_SENTENCE</span>={String(b.snapToSentence)}
          </div>
          <div>
            <span className="text-emerald-300">CLIP_LOOP_ENDING</span>={String(l.enabled)}
          </div>
          <div>
            <span className="text-emerald-300">CLIP_SNAP_MAX_EXTEND_S</span>={b.maxExtendS}
          </div>
          <div>
            <span className="text-emerald-300">CLIP_SNAP_MAX_SHRINK_S</span>={b.maxShrinkS}
          </div>
          <div>
            <span className="text-emerald-300">CLIP_SNAP_START_TO_SENTENCE</span>={String(b.snapStart)}
          </div>
          <div>
            <span className="text-emerald-300">CLIP_LOOP_FADE_MS</span>={Math.round(l.fadeS * 1000)}
          </div>
        </div>
        <p className="text-[11px] text-slate-500 mt-2">
          Info di Telegram: <code className="text-slate-300">/boundary</code>
        </p>
      </div>
    </section>
  );
}
