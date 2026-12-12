import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { KeyRound, X } from 'lucide-react';
import { getPortalAccount } from '../services/portal';
import { ViewState } from '../types';

/** Set before opening Settings: Settings opens the portal section and its "Change login" form. */
export const CHANGE_LOGIN_KEY = 'portal_change_login';

const snoozeKey = (uid: string) => `portal_pw_prompt_snooze_${uid}`;
const SNOOZE_MS = 24 * 3600 * 1000;   // "Later" hides it for a day
const STUCK_MS = 12 * 3600 * 1000;    // only after the login has been failing for a while, not one hiccup

/**
 * GIU makes students change their portal password every so often. When that happens the saved
 * login stops working and every check fails with "Wrong username or password". This small card
 * tells the student and takes them straight to the form to type the new one.
 */
const PortalPasswordPrompt: React.FC<{ userId: string | undefined; ready: boolean; view: ViewState; onNavigate: (v: ViewState) => void }> = ({ userId, ready, view, onNavigate }) => {
  const [show, setShow] = useState(false);

  const check = useCallback(async () => {
    if (!userId) return;
    try {
      const snoozed = Number(localStorage.getItem(snoozeKey(userId)) || 0);
      if (snoozed && Date.now() - snoozed < SNOOZE_MS) { setShow(false); return; }
    } catch { /* private mode: still check */ }
    const a = await getPortalAccount();
    const rejected = !!a && a.last_status === 'error' && /wrong username or password/i.test(a.last_error || '');
    const lastOk = a?.last_ok_at ? new Date(a.last_ok_at).getTime() : 0;
    setShow(rejected && Date.now() - lastOk > STUCK_MS);
  }, [userId]);

  useEffect(() => {
    if (!ready || !userId) return;
    const t = setTimeout(check, 2500); // after the app has settled, never on top of the first paint
    const again = () => { void check(); };
    window.addEventListener('portal-settings-changed', again); // new login saved: it hides itself
    return () => { clearTimeout(t); window.removeEventListener('portal-settings-changed', again); };
  }, [ready, userId, check]);

  const later = () => {
    setShow(false);
    try { if (userId) localStorage.setItem(snoozeKey(userId), String(Date.now())); } catch { /* ignore */ }
  };

  const update = () => {
    setShow(false);
    try { sessionStorage.setItem(CHANGE_LOGIN_KEY, '1'); } catch { /* ignore */ }
    onNavigate('settings');
  };

  const visible = show && view !== 'settings';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="alert"
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          className="fixed inset-x-4 z-[1500] mx-auto flex max-w-[420px] items-center gap-2.5 rounded-full py-1.5 pl-4 pr-1.5"
          style={{
            bottom: 'calc(env(safe-area-inset-bottom) + 104px)',
            background: 'var(--sheet-bg)',
            border: '1px solid var(--line)',
            boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
            backdropFilter: 'var(--glass-blur)',
            WebkitBackdropFilter: 'var(--glass-blur)',
          }}
        >
          <KeyRound size={17} className="shrink-0" style={{ color: '#f5b942' }} />
          <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>Portal password changed?</span>
          <button onClick={update} className="shrink-0 rounded-full border-0 px-3.5 py-2 text-[14px] font-bold" style={{ background: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
            Update
          </button>
          <button onClick={later} aria-label="Dismiss" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent" style={{ color: 'var(--text-muted)' }}>
            <X size={15} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default PortalPasswordPrompt;
