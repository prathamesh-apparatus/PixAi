import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Copy, Heart, Maximize2, ImageIcon, X } from 'lucide-react';
import ImageViewer from './ImageViewer';
import { api } from '../services/api';
import { useToast } from './Toasts';

/** Centre stage: while generating, ONE fixed progress bar whose fill
 *  grows smoothly 0 → ~98% (the track never moves; nothing bounces);
 *  when generation finishes, the image itself fills this same stage box. */
export default function ImagePreview({ record, onRegenerate, onFavoriteChanged, onClear, busy = false, statusText = '', bare = false }) {
  // In bare (Player) mode the preview FILLS the space it is given — the
  // media area flexes instead of using a fixed height, so the workspace
  // never needs a page scrollbar.
  const shell = bare ? 'flex flex-col flex-1 min-h-0' : 'card';
  const toast = useToast();
  const [full, setFull] = useState(false);
  const [fav, setFav] = useState(false);
  const [progress, setProgress] = useState(0);
  useEffect(() => { setFav(!!(record && record.favorite)); }, [record]);
  useEffect(() => {
    if (!busy) { setProgress(0); return undefined; }
    setProgress(0);
    // Smooth asymptotic climb: fast at first, easing as it nears the top.
    // The fill width transitions linearly between ticks, so the motion is
    // one continuous glide — no jumps, no shaking.
    const t = setInterval(() => {
      setProgress((p) => (p >= 98 ? 98 : p + (98 - p) * 0.028 + 0.12));
    }, 120);
    return () => clearInterval(t);
  }, [busy]);

  if (busy) {
    const pct = Math.floor(progress);
    return (
      <div className={`${shell} ${bare ? '' : 'min-h-[320px]'} flex flex-col items-center justify-center text-center p-6`}>
        <p className="font-semibold text-sm">Generating your image…</p>
        {statusText && <p className="mt-1.5 text-xs text-mute">{statusText}</p>}
        <div className="w-[320px] max-w-full mt-6">
          <div className="h-2 rounded-full bg-[#e2efe1] overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${progress}%`, background: 'linear-gradient(90deg, #4ade80, #16a34a)', transition: 'width 0.3s linear' }} />
          </div>
          <div className="flex justify-between mt-2 text-[11px] font-medium text-mute">
            <span>Generating</span>
            <span>{pct}%</span>
          </div>
        </div>
      </div>
    );
  }

  if (!record) {
    return (
      <div className={`${shell} ${bare ? '' : 'min-h-[300px]'} flex flex-col items-center justify-center text-center p-6`}>
        <div className="w-12 h-12 flex items-center justify-center text-cy" style={{ borderRadius: 16, background: '#e4f5e4', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.7)' }}>
          <ImageIcon size={22} />
        </div>
        <p className="mt-3 text-xs text-mute max-w-[280px] leading-relaxed">Your generated image will appear here. Write a prompt in the bar below and hit Generate.</p>
      </div>
    );
  }
  const url = api.imageUrl(record.image_path);
  return (
    <div className={`${shell} overflow-hidden anim-zoom`}>
      <div className="flex items-center gap-3 px-3.5 py-2.5 border-b border-line">
        <h3 className="font-semibold text-sm truncate flex-1">{record.model_name}</h3>
        <span className="badge-mute hidden sm:inline-flex">{new Date(record.created_at).toLocaleString()}</span>
        <button className="btn-ghost !px-2.5 !py-1.5" onClick={() => setFull(true)} title="Full screen preview"><Maximize2 size={14} /></button>
        {onClear && (
          <button className="btn-ghost btn-danger !px-2.5 !py-1.5" onClick={onClear} title="Clear the stage (the image stays in History and Documents)">
            <X size={14} />
          </button>
        )}
      </div>
      <div className={`relative bg-[#eef4ee] ${bare ? 'flex-1 min-h-0' : 'h-[400px]'}`}>
        <img src={url} alt={record.prompt} className={`${bare ? 'absolute inset-0 ' : ''}w-full h-full object-contain anim-fade`} key={record.id} />
      </div>
      <div className="px-3.5 pt-2.5">
        <p className="text-sm leading-relaxed line-clamp-2">{record.prompt}</p>
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          <span className="badge-info">{record.provider_name}</span>
          {record.width && <span className="badge-mute">{record.width} × {record.height}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2 p-3">
        <button className="pill hover:border-rose-400/60" title={fav ? 'Remove from favorites' : 'Add to favorites'}
          onClick={async () => { const r = await api.historyFavorite(record.id); const next = r ? !!r.favorite : !fav; setFav(next); onFavoriteChanged && onFavoriteChanged(); }}>
          <Heart size={16} className={fav ? 'text-rose-500 fill-rose-500' : 'text-slate-400'} />
          <span className="text-xs font-medium">{fav ? 'Favorited' : 'Favorite'}</span>
        </button>
        <button className="pill hover:border-slate-500" title="Copy prompt"
          onClick={() => { navigator.clipboard.writeText(record.prompt); toast('Prompt copied.', 'success'); }}>
          <Copy size={15} /> <span className="text-xs font-medium">Prompt</span>
        </button>
        <button className="pill hover:border-slate-500" title="Copy the image — paste it anywhere with Ctrl+V"
          onClick={async () => { const r = await api.copyImage(record.id); if (r && r.ok) toast('Image copied — paste it anywhere with Ctrl+V.', 'success'); else toast('Could not copy that image.', 'error'); }}>
          <ImageIcon size={15} /> <span className="text-xs font-medium">Copy image</span>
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
