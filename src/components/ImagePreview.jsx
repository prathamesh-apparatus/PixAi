import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Copy, Heart, Maximize2, ImageIcon, X, Sparkles } from 'lucide-react';
import ImageViewer from './ImageViewer';
import { api } from '../services/api';
import { useToast } from './Toasts';

const GEN_STEPS = ['Reading your prompt', 'Choosing the best free model', 'Generating with AI', 'Saving your image'];
const DOT_COLORS = ['#4285F4', '#EA4335', '#FBBC05', '#34A853']; // Google dots, Ray's GIF reference

/** Centre stage: title bar on top of one big soft-rounded image card,
 *  action bar underneath — favorite pill left, Preview ghost button,
 *  solid green Download on the right. */
export default function ImagePreview({ record, onRegenerate, onFavoriteChanged, onClear, busy = false, statusText = '' }) {
  const toast = useToast();
  const [full, setFull] = useState(false);
  const [fav, setFav] = useState(false);
  const [step, setStep] = useState(0);
  useEffect(() => { setFav(!!(record && record.favorite)); }, [record]);
  useEffect(() => {
    if (!busy) { setStep(0); return undefined; }
    const t = setInterval(() => setStep((s) => Math.min(s + 1, GEN_STEPS.length - 1)), 3000);
    return () => clearInterval(t);
  }, [busy]);

  if (busy) {
    // Ray's pick (2026-11-30): the Google four-dot bounce from his GIF,
    // plus a progress track whose marker is a wand sparkle gliding along
    // the fill (his progress reference used a plane; ours is a sparkle),
    // and the live step label underneath.
    return (
      <div className="card h-full min-h-[380px] flex flex-col items-center justify-center text-center p-6 overflow-hidden relative">
        <div className="flex items-end gap-3 h-[34px]">
          {DOT_COLORS.map((c, i) => (
            <span key={c} className="g-dot block w-[15px] h-[15px] rounded-full" style={{ background: c, animationDelay: `${i * 0.13}s`, boxShadow: '0 4px 10px rgba(21,74,36,0.18)' }} />
          ))}
        </div>
        <p className="mt-5 font-semibold text-sm relative">Generating your image…</p>
        {statusText && <p className="mt-1 text-xs text-mute relative">{statusText}</p>}
        <div className="relative w-[280px] max-w-full mt-7">
          <div className="h-2 rounded-full bg-[#e2efe1] overflow-hidden">
            <div className="gen-fill h-full rounded-full" style={{ background: 'linear-gradient(90deg, #4ade80, #16a34a)' }} />
          </div>
          <span className="gen-glide absolute -top-[10px] w-[26px] h-[26px] rounded-full bg-white flex items-center justify-center" style={{ boxShadow: '0 4px 12px rgba(21,74,36,0.25)', border: '1px solid #d9e8d8' }}>
            <Sparkles size={13} className="text-green-600" />
          </span>
        </div>
        <div className="flex flex-wrap justify-center gap-1.5 mt-5">
          {GEN_STEPS.map((s, i) => (
            <span key={s} className={`text-[10px] font-semibold px-2 py-1 rounded-full ${i <= step ? 'bg-green-500/15 text-green-700' : 'bg-panel2 text-mute'}`}>
              {i + 1}. {s}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="card h-full min-h-[340px] flex flex-col items-center justify-center text-center p-6">
        <div className="w-12 h-12 flex items-center justify-center text-cy" style={{ borderRadius: 16, background: '#e4f5e4', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.7)' }}>
          <ImageIcon size={22} />
        </div>
        <p className="mt-3 text-xs text-mute max-w-[280px] leading-relaxed">Your generated image will appear here. Write a prompt in the bar below and hit Generate.</p>
      </div>
    );
  }
  const url = api.imageUrl(record.image_path);
  return (
    <div className="card overflow-hidden anim-zoom">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-line">
        <h3 className="font-semibold text-sm truncate flex-1">{record.model_name}</h3>
        <span className="badge-mute hidden sm:inline-flex">{new Date(record.created_at).toLocaleString()}</span>
        <button className="btn-ghost !px-2.5 !py-1.5" onClick={() => setFull(true)} title="Full screen preview"><Maximize2 size={14} /></button>
        {onClear && (
          <button className="btn-ghost !px-2.5 !py-1.5" onClick={onClear} title="Clear the stage (the image stays in History and Documents)">
            <X size={14} />
          </button>
        )}
      </div>
      <div className="relative bg-[#eef4ee]">
        <img src={url} alt={record.prompt} className="w-full max-h-[520px] object-contain anim-fade" key={record.id} />
      </div>
      <div className="px-4 pt-3">
        <p className="text-sm leading-relaxed line-clamp-2">{record.prompt}</p>
        <div className="flex flex-wrap gap-1.5 mt-2">
          <span className="badge-info">{record.provider_name}</span>
          {record.width && <span className="badge-mute">{record.width} × {record.height}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2.5 p-4">
        <button className="pill hover:border-rose-400/60" title={fav ? 'Remove from favorites' : 'Add to favorites'}
          onClick={async () => { const r = await api.historyFavorite(record.id); const next = r ? !!r.favorite : !fav; setFav(next); onFavoriteChanged && onFavoriteChanged(); }}>
          <Heart size={16} className={fav ? 'text-rose-500 fill-rose-500' : 'text-slate-400'} />
          <span className="text-xs font-medium">{fav ? 'Favorited' : 'Favorite'}</span>
        </button>
        <button className="pill hover:border-slate-500" title="Copy prompt"
          onClick={() => { navigator.clipboard.writeText(record.prompt); toast('Prompt copied.', 'success'); }}>
          <Copy size={15} /> <span className="text-xs font-medium">Prompt</span>
        </button>
        <button className="pill hover:border-slate-500" title="Regenerate with the same prompt"
          onClick={() => onRegenerate && onRegenerate(record)}>
          <RefreshCw size={15} /> <span className="text-xs font-medium">Regenerate</span>
        </button>
        <button className="btn-ghost ml-auto !px-6 !py-3" onClick={() => setFull(true)}>Preview</button>
        <button className="btn-primary !px-6 !py-3"
          onClick={async () => { const r = await api.downloadImage(record.id); if (r.ok) toast('Image saved.', 'success'); }}>
          <Download size={16} /> Download
        </button>
      </div>
      {full && (
        <ImageViewer record={record} onClose={() => setFull(false)}
          onRegenerate={onRegenerate ? (r) => { setFull(false); onRegenerate(r); } : undefined} />
      )}
    </div>
  );
}
