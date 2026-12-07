/**
 * 🔎 SEO OPTIMIZER, 📚 AUTO-PLAYLIST & 📝 TEMPLATE DESKRIPSI — section dashboard (FITUR BARU!)
 * Server component terpisah supaya src/app/page.tsx tidak berubah banyak.
 * Konfigurasi: src/lib/seo-config.ts · Logika: seo-optimizer.ts, playlist-manager.ts, description-template.ts
 */
import {
  DESCRIPTION_PLACEHOLDERS,
  getDefaultDescriptionTemplate,
  getFullVideoLabel,
  getPlaylistConfig,
  getSeoConfig,
  isDescriptionTemplateEnabled,
  isFullVideoLinkEnabled,
} from "@/lib/seo-config";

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

export default function SeoPlaylistSection() {
  const seo = getSeoConfig();
  const pl = getPlaylistConfig();
  const tplOn = isDescriptionTemplateEnabled();
  const tpl = getDefaultDescriptionTemplate();
  const modeLabel =
    pl.mode === "source" ? "per video sumber" : pl.mode === "niche" ? "per niche" : "per video sumber + per niche";

  return (
    <section className="bg-gradient-to-br from-sky-500/10 to-indigo-600/10 border-2 border-sky-500/40 rounded-2xl p-6 space-y-5">
      <div>
        <h2 className="text-xl font-bold text-sky-400 flex items-center gap-2 flex-wrap">
          🔎 SEO Optimizer &amp; Auto-Playlist
          <span className="text-xs bg-sky-500/20 border border-sky-500/40 text-sky-300 px-2 py-0.5 rounded-full">
            Fitur Baru!
          </span>
        </h2>
        <p className="text-slate-400 text-sm mt-1">
          Kata kunci dari YouTube autocomplete untuk judul &amp; hashtag, klip otomatis masuk playlist, dan deskripsi
          dari template per user (<code className="text-slate-300">/description</code>) lengkap dengan link Full video.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-sky-300">🔎 SEO Keyword</h3>
            <Badge on={seo.enabled} />
          </div>
          <ul className="text-xs text-slate-400 space-y-1 list-disc list-inside">
            <li>
              Judul: <span className="text-sky-200">{seo.titleMode}</span> (maks. {seo.titleMaxChars} karakter)
            </li>
            <li>
              Hashtag: maks. <span className="text-sky-200">{seo.maxHashtags}</span> per klip
            </li>
            <li>
              Wajib: <span className="text-sky-200">{seo.baseHashtags.map((h) => `#${h}`).join(" ") || "-"}</span>
            </li>
            <li>Tags klip diperkaya frasa autocomplete</li>
          </ul>
        </div>

        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-sky-300">📚 Auto-Playlist</h3>
            <Badge on={pl.enabled} />
          </div>
          <ul className="text-xs text-slate-400 space-y-1 list-disc list-inside">
            <li>
              Mode: <span className="text-sky-200">{modeLabel}</span>
            </li>
            <li>
              Sumber: <code className="text-sky-200">{pl.sourceTemplate}</code>
            </li>
            <li>
              Niche: <code className="text-sky-200">{pl.nicheTemplate}</code>
            </li>
            <li>
              Privasi: <span className="text-sky-200">{pl.privacy}</span>
            </li>
          </ul>
          <p className="text-[10px] text-amber-300/80">
            Butuh izin YouTube tambahan — user lama: /disconnect lalu /connect sekali lagi.
          </p>
        </div>

        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-sky-300">📝 Template Deskripsi</h3>
            <Badge on={tplOn} />
          </div>
          <ul className="text-xs text-slate-400 space-y-1 list-disc list-inside">
            <li>Atur per user: <code className="text-sky-200">/description</code></li>
            <li>
              Link Full video: <span className="text-sky-200">{isFullVideoLinkEnabled() ? "otomatis" : "mati"}</span>{" "}
              ({getFullVideoLabel()})
            </li>
            <li>YouTube: link langsung ke menit klip diambil</li>
          </ul>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
          <div className="text-xs text-slate-300 font-semibold mb-2">Template default</div>
          <pre className="text-xs text-sky-100 bg-slate-950/70 border border-slate-700/50 rounded-lg p-3 whitespace-pre-wrap">
            {tpl}
          </pre>
        </div>
        <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
          <div className="text-xs text-slate-300 font-semibold mb-2">Placeholder</div>
          <div className="grid grid-cols-1 gap-1 text-xs text-slate-400">
            {DESCRIPTION_PLACEHOLDERS.map((p) => (
              <div key={p.key}>
                <code className="text-sky-300">{p.key}</code> — {p.desc}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-slate-900/60 rounded-xl p-4 border border-slate-700/50">
        <div className="text-xs text-slate-300 font-semibold mb-2">⚙️ Ubah lewat Railway → Variables</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-xs font-mono text-slate-400">
          <div>
            <span className="text-sky-300">SEO_ENABLED</span>={String(seo.enabled)}
          </div>
          <div>
            <span className="text-sky-300">SEO_TITLE_MODE</span>={seo.titleMode}
          </div>
          <div>
            <span className="text-sky-300">SEO_MAX_HASHTAGS</span>={seo.maxHashtags}
          </div>
          <div>
            <span className="text-sky-300">SEO_BASE_HASHTAGS</span>={seo.baseHashtags.join(",")}
          </div>
          <div>
            <span className="text-sky-300">PLAYLIST_ENABLED</span>={String(pl.enabled)}
          </div>
          <div>
            <span className="text-sky-300">PLAYLIST_MODE</span>={pl.mode}
          </div>
          <div>
            <span className="text-sky-300">DESCRIPTION_TEMPLATE_ENABLED</span>={String(tplOn)}
          </div>
          <div>
            <span className="text-sky-300">SEO_FULL_VIDEO_LINK</span>={String(isFullVideoLinkEnabled())}
          </div>
        </div>
        <p className="text-[11px] text-slate-500 mt-2">
          Info di Telegram: <code className="text-slate-300">/seo</code> · <code className="text-slate-300">/playlist</code>{" "}
          · <code className="text-slate-300">/description</code>
        </p>
      </div>
    </section>
  );
}
