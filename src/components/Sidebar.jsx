import React from 'react';
import { Sparkles, History, Heart, Settings, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import Logo from './Logo';

// Providers & Models is intentionally NOT in the sidebar (Ray: the media
// team works from Create/History/Favorites; provider admin is not a
// sidebar item). The page code stays in the app, just unlisted.
const ITEMS = [
  { key: 'create', label: 'Create Image', icon: Sparkles },
  { key: 'history', label: 'Image History', icon: History },
  { key: 'favorites', label: 'Favorites', icon: Heart },
];

function NavButton({ item, active, collapsed, onNavigate }) {
  const Icon = item.icon;
  return (
    <button onClick={() => onNavigate(item.key)} title={item.label}
      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm ${active ? 'text-white' : 'text-[#3d5741] hover:bg-panel hover:text-[#14532d] hover:translate-x-0.5'}`}
      style={active
        ? { borderRadius: 14, background: 'linear-gradient(135deg, #2fbf5a, #16a34a)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35), 0 8px 20px rgba(34,197,94,0.35)' }
        : { borderRadius: 14 }}>
      <Icon size={18} className={active ? 'text-white' : 'text-mute'} />
      {!collapsed && <span className="truncate font-medium">{item.label}</span>}
    </button>
  );
}

export default function Sidebar({ page, onNavigate, collapsed, onToggle }) {
  return (
    <aside className={`flex flex-col bg-navy border-r border-line transition-all duration-300 ${collapsed ? 'w-[72px]' : 'w-60'}`}>
      {collapsed ? (
        <div className="flex flex-col items-center gap-2 py-3.5">
          <Logo collapsed />
          <button onClick={onToggle} title="Expand sidebar"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-mute hover:text-[#14532d] hover:bg-panel transition-colors">
            <PanelLeftOpen size={16} />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 px-4 h-16">
          <Logo collapsed={false} />
          <button onClick={onToggle} title="Collapse sidebar"
            className="ml-auto w-8 h-8 shrink-0 flex items-center justify-center rounded-lg text-mute hover:text-[#14532d] hover:bg-panel transition-colors">
            <PanelLeftClose size={16} />
          </button>
        </div>
      )}
      <nav className="flex-1 py-2 px-3 space-y-1.5 overflow-y-auto">
        {ITEMS.map((item) => (
          <NavButton key={item.key} item={item} active={page === item.key} collapsed={collapsed} onNavigate={onNavigate} />
        ))}
      </nav>
      <div className="p-3 border-t border-line">
        <NavButton item={{ key: 'settings', label: 'Settings', icon: Settings }}
          active={page === 'settings'} collapsed={collapsed} onNavigate={onNavigate} />
      </div>
    </aside>
  );
}
