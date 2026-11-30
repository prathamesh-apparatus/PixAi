import React from 'react';
import { Sparkles, History, Heart, Settings } from 'lucide-react';
import Logo from '../components/Logo';

const TITLES = {
  create: 'Create Image', history: 'Image History', favorites: 'Favorites',
  providers: 'Providers & Models', settings: 'Settings',
};

const NAV = [
  { key: 'create', label: 'Create', icon: Sparkles },
  { key: 'history', label: 'History', icon: History },
  { key: 'favorites', label: 'Favorites', icon: Heart },
  { key: 'settings', label: 'Settings', icon: Settings },
];

/**
 * CapCut-style app shell (Ray's reference): NO sidebar. A slim top bar
 * (logo left, workspace title centre, version right) and below it an
 * icon nav strip like CapCut's Media / Audio / Text toolbar. Pages render
 * as workspace panels underneath.
 */
export default function MainLayout({ page, onNavigate, version, children }) {
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="h-12 flex items-center gap-3 px-3.5 shrink-0">
        <Logo />
        <h1 className="absolute left-1/2 -translate-x-1/2 text-[13px] font-semibold text-[#33513a] hidden md:block">
          {TITLES[page] || 'PixAi'} — Workspace
        </h1>
        <div className="ml-auto flex items-center gap-2.5">
          <span className="badge-mute">v{version}</span>
        </div>
      </header>
      <nav className="flex items-center gap-1 px-3 pb-1.5 shrink-0 overflow-x-auto">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = page === item.key;
          return (
            <button key={item.key} onClick={() => onNavigate(item.key)}
              className={`flex flex-col items-center gap-0.5 px-3.5 py-1.5 rounded-xl min-w-[64px] transition-all ${active ? 'text-green-700 bg-green-500/10' : 'text-mute hover:text-[#14532d] hover:bg-white/60'}`}>
              <Icon size={17} className={active ? 'text-green-600' : ''} />
              <span className="text-[10px] font-semibold leading-none">{item.label}</span>
            </button>
          );
        })}
      </nav>
      <main className="flex-1 overflow-y-auto px-2.5 pb-2.5">
        <div key={page} className="anim-page max-w-[1560px] mx-auto">{children}</div>
      </main>
    </div>
  );
}
