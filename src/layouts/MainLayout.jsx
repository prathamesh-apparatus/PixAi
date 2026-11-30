import React from 'react';
import { Sparkles, History, Heart, Settings } from 'lucide-react';
import logoUrl from '../assets/pixai-logo.png';

const NAV = [
  { key: 'create', label: 'Create', icon: Sparkles },
  { key: 'history', label: 'History', icon: History },
  { key: 'favorites', label: 'Favorites', icon: Heart },
  { key: 'settings', label: 'Settings', icon: Settings },
];

/**
 * CapCut-style shell with ONE slim header row (Ray: the header must take
 * very little space): logo + name left, page nav inline, version right.
 * No sidebar, no second nav strip, no centred title block.
 */
export default function MainLayout({ page, onNavigate, version, children }) {
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="h-11 flex items-center gap-2 px-3 shrink-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <img src={logoUrl} alt="PixAi logo" className="w-6 h-6 rounded-full object-contain shrink-0" />
          <span className="font-extrabold text-[15px] tracking-tight leading-none">Pix<span className="grad-text">Ai</span></span>
        </div>
        <nav className="flex items-center gap-1 ml-3 overflow-x-auto">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = page === item.key;
            return (
              <button key={item.key} onClick={() => onNavigate(item.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${active ? 'text-green-700 bg-green-500/10' : 'text-mute hover:text-[#14532d] hover:bg-white/60'}`}>
                <Icon size={14} className={active ? 'text-green-600' : ''} />
                {item.label}
              </button>
            );
          })}
        </nav>
        <span className="badge-mute ml-auto shrink-0">v{version}</span>
      </header>
      <main className="flex-1 overflow-y-auto px-2 pb-2">
        <div key={page} className="anim-page max-w-[1560px] mx-auto">{children}</div>
      </main>
    </div>
  );
}
