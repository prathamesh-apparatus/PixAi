import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info } from 'lucide-react';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

const ICONS = { success: CheckCircle2, warn: AlertTriangle, error: XCircle, info: Info };
const COLORS = { success: 'text-emerald-300', warn: 'text-amber-300', error: 'text-rose-300', info: 'text-green-300' };
// Ray: white cards blended into the light UI and the messages were hard
// to see — toasts are now DARK, high-contrast boxes, coloured by kind:
// deep green (success/info), dark amber (warning), dark red (error),
// always with white text.
const BOX = { success: 'bg-[#14532d]', info: 'bg-[#14532d]', warn: 'bg-[#713f12]', error: 'bg-[#7f1d1d]' };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const lastPushRef = useRef({ key: '', at: 0 });
  const push = useCallback((message, kind = 'info') => {
    // Never spam the same message twice in quick succession (Ray's
    // screen filled with repeated mic warnings) — identical repeats
    // within 2.5s are dropped.
    const key = `${kind}:${message}`;
    const now = Date.now();
    if (lastPushRef.current.key === key && now - lastPushRef.current.at < 2500) return;
    lastPushRef.current = { key, at: now };
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed top-5 right-5 z-[100] space-y-2 w-[340px] max-w-[90vw]">
        {toasts.map((t) => {
          const Icon = ICONS[t.kind] || Info;
          return (
            <div key={t.id} className={`anim-toast px-4 py-3 flex gap-3 items-start shadow-2xl rounded-2xl border border-white/15 text-white ${BOX[t.kind] || BOX.info}`}>
              <Icon size={18} className={`${COLORS[t.kind]} shrink-0 mt-0.5`} />
              <div className="text-sm leading-snug">{t.message}</div>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
