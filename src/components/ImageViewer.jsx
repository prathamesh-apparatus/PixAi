import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, RefreshCw, Download, Images } from 'lucide-react';
import { api } from '../services/api';
import { useToast } from './Toasts';

/** Full-screen preview POPUP (Ray): rendered through a portal on
 *  document.body, so it always covers the whole app window — page
 *  animations (transforms) and scroll containers can no longer trap it
 *  inside a panel or push it down the page. The image is contain-fit in
 *  the space between the header and the caption: no scrolling, ever.
 *  Esc, the X, or a click outside the image closes it. */
export default function ImageViewer({ record, onClose, onRegenerate }) {
  const toast = useToast();
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  if (!record) return null;
  return createPortal((
    <div className="fixed inset-0 z-[95] bg-black/[0.97] flex flex-col anim-fade" onClick={onClose}>
      <div className="flex items-center gap-3 px-5 h-14 shrink-0" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <div className="text-sm font-semibold truncate text-white">{record.model_name}</div>
          <div className="text-[11px] text-slate-400 truncate">{record.provider_name} · {new Date(record.created_at).toLocaleString()}</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {onRegenerate && (
            <button className="pill hover:border-slate-500" onClick={() => onRegenerate(record)}>
              <RefreshCw size={14} /> <span className="text-xs font-medium">Regenerate</span>
            </button>
          )}
          <button className="pill hover:border-slate-500" onClick={async () => { const r = await api.copyImage(record.id); if (r && r.ok) toast('Image copied — paste it anywhere with Ctrl+V.', 'success'); else toast('Could not copy that image.', 'error'); }}>
            <Images size={14} /> <span className="text-xs font-medium">Copy image</span>
          </button>
          <button className="pill hover:border-slate-500" onClick={async () => { const r = await api.downloadImage(record.id); if (r.ok) toast('Image saved.', 'success'); }}>
            <Download size={14} /> <span className="text-xs font-medium">Download</span>
          </button>
          <button className="w-9 h-9 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors" onClick={onClose} title="Close (Esc)">
            <X size={17} />
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center px-6" onClick={(e) => e.stopPropagation()}>
        <img src={api.imageUrl(record.image_path)} alt={record.prompt} className="max-w-full max-h-full object-contain anim-zoom" style={{ borderRadius: 12 }} />
      </div>
      <p className="px-6 py-4 text-center text-xs text-slate-400 leading-relaxed max-w-3xl mx-auto shrink-0" onClick={(e) => e.stopPropagation()}>{record.prompt}</p>
    </div>
  ), document.body);
}
