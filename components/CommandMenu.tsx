import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Search, LayoutDashboard, Calendar, ListChecks, Folder, Settings, CheckSquare, Calculator,
  Dumbbell, GraduationCap, UserCheck, Armchair, Plus, Sparkles, LifeBuoy, RefreshCw, X, ChevronRight,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ViewState } from '../types';
import { readProjectsCache, timeLeft, urgency } from '../services/projects';
import { SEARCH_EVENT, requestOpenMilestone, requestNewProject } from '../lib/deeplink';

/**
 * Cmd+K / Ctrl+K command menu (Linear style) plus single-key shortcuts.
 * Opens instantly with no animation on purpose: it's a keyboard tool you use many times a day.
 * Shortcuts never fire while you type in a field or while a sheet is open.
 */

export const isMac = () => {
  if (typeof navigator === 'undefined') return false;
  const p = (navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(p);
};
/** "⌘" on Mac, "Ctrl" elsewhere. */
export const modKey = () => (isMac() ? '⌘' : 'Ctrl');

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
};

export const Kbd: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd
    className="inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 text-[11px] font-bold leading-[20px]"
    style={{ background: 'var(--surface-2)', color: 'var(--text-muted)', border: '1px solid var(--line)', fontFamily: 'inherit' }}
  >
    {children}
  </kbd>
);

interface Item {
  id: string;
  label: string;
  group: 'Jump to' | 'Actions';
  icon: React.ElementType;
  keys?: string;          // single-key shortcut (hardware keyboards)
  words?: string;         // extra search words
  run: () => void;
}

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const AMBER = '#f5b942';

const CommandMenu: React.FC<{
  enabled: boolean;
  onNavigate: (v: ViewState) => void;
  onNewClass: () => void;
  onImport: () => void;
  onSupport: () => void;
  onSync?: () => Promise<boolean>;
  isAdmin?: boolean;
}> = ({ enabled, onNavigate, onNewClass, onImport, onSupport, onSync, isAdmin }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const items: Item[] = useMemo(() => {
    const list: Item[] = [
      { id: 'home', label: 'Home', group: 'Jump to', icon: LayoutDashboard, keys: '1', words: 'dashboard today', run: () => onNavigate('dashboard') },
      { id: 'schedule', label: 'Schedule', group: 'Jump to', icon: Calendar, keys: '2', words: 'week classes timetable', run: () => onNavigate('schedule') },
      { id: 'projects', label: 'Projects', group: 'Jump to', icon: ListChecks, keys: '3', words: 'deadlines assignments', run: () => onNavigate('projects') },
      { id: 'files', label: 'Files', group: 'Jump to', icon: Folder, keys: '4', words: 'materials cms course files pdf', run: () => onNavigate('materials') },
      { id: 'settings', label: 'Settings', group: 'Jump to', icon: Settings, keys: '5', words: 'preferences account theme', run: () => onNavigate('settings') },
      { id: 'todo', label: 'To-Do', group: 'Jump to', icon: CheckSquare, keys: 'T', words: 'tasks list', run: () => onNavigate('todo') },
      { id: 'grades', label: 'Grade calculator', group: 'Jump to', icon: Calculator, keys: 'G', words: 'grades courses gpa', run: () => onNavigate('grades') },
      { id: 'portal', label: 'Portal grades', group: 'Jump to', icon: GraduationCap, words: 'giu portal marks', run: () => onNavigate('portal_grades') },
      { id: 'attendance', label: 'Attendance', group: 'Jump to', icon: UserCheck, words: 'absence portal', run: () => onNavigate('attendance') },
      { id: 'seats', label: 'Exam seats', group: 'Jump to', icon: Armchair, words: 'exam hall seat', run: () => onNavigate('exam_seats') },
      { id: 'gym', label: 'Gym', group: 'Jump to', icon: Dumbbell, words: 'workout fitness food water', run: () => onNavigate('gym') },
      { id: 'new', label: 'New class', group: 'Actions', icon: Plus, keys: 'N', words: 'add event exam lecture', run: onNewClass },
      { id: 'import', label: 'Import schedule', group: 'Actions', icon: Sparkles, keys: 'I', words: 'smart import photo screenshot ai', run: onImport },
    ];
    if (isAdmin) list.push({ id: 'newproject', label: 'New project', group: 'Actions', icon: ListChecks, words: 'add project course admin', run: () => { onNavigate('projects'); requestNewProject(); } });
    if (onSync) list.push({
      id: 'sync', label: 'Sync now', group: 'Actions', icon: RefreshCw, words: 'save refresh cloud backup',
      run: () => {
        setSyncing(true);
        onSync().then(ok => { if (ok) toast.success('Synced'); }).finally(() => setSyncing(false));
      },
    });
    list.push({ id: 'support', label: 'Contact support', group: 'Actions', icon: LifeBuoy, words: 'help ticket message', run: onSupport });
    return list;
  }, [onNavigate, onNewClass, onImport, onSupport, onSync, isAdmin]);

  // next deadlines (project milestones that are not submitted), nearest first
  const deadlines = useMemo(() => {
    if (!open) return [];
    const data = readProjectsCache();
    if (!data) return [];
    const now = Date.now();
    const byId = new Map(data.projects.map(p => [p.id, p]));
    return data.milestones
      .filter(m => !m.hidden && !m.cancelled && !data.progress[m.id]?.submitted && new Date(m.due_at).getTime() > now)
      .filter(m => { const p = byId.get(m.project_id); return !!p && !p.archived; })
      .sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime())
      .slice(0, 3)
      .map(m => {
        const p = byId.get(m.project_id)!;
        return { id: m.id, projectId: p.id, title: m.title, course: p.course_name || p.title, due: m.due_at };
      });
  }, [open]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!q) return items;
    return items.filter(i => `${i.label} ${i.words || ''}`.toLowerCase().includes(q));
  }, [items, q]);
  const shownDeadlines = q ? deadlines.filter(d => `${d.title} ${d.course}`.toLowerCase().includes(q)) : deadlines;

  const close = () => {
    setOpen(false);
    returnFocus.current?.focus?.();
  };
  const runItem = (i: Item | undefined) => {
    if (!i) return;
    setOpen(false);
    i.run();
  };

  // global keys: Cmd/Ctrl+K toggles; single keys run their shortcut; the Home search button opens it too
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(o => {
          if (!o) returnFocus.current = document.activeElement as HTMLElement | null;
          return !o;
        });
        return;
      }
      if (open || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isTyping(e.target) || document.body.dataset.sheet) return; // typing, or a sheet is up
      const key = e.key.length === 1 ? e.key.toUpperCase() : '';
      const hit = items.find(i => i.keys === key);
      if (hit) { e.preventDefault(); hit.run(); }
    };
    const onOpen = () => { returnFocus.current = document.activeElement as HTMLElement | null; setOpen(true); };
    window.addEventListener('keydown', onKey);
    window.addEventListener(SEARCH_EVENT, onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener(SEARCH_EVENT, onOpen); };
  }, [enabled, open, items]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);
  useEffect(() => { setActive(0); }, [query]);

  if (!open || !enabled) return null;

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => (shown.length ? (a + 1) % shown.length : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => (shown.length ? (a - 1 + shown.length) % shown.length : 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); runItem(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') { e.preventDefault(); } // focus stays in the menu
  };

  const openDeadline = (d: { id: string; projectId: string }) => {
    setOpen(false);
    onNavigate('projects');
    requestOpenMilestone(d.projectId, d.id);
  };

  const head = 'px-1 pb-2 pt-5 text-[0.72rem] font-bold uppercase tracking-[0.08em]';
  const card: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--line)' };
  const groups: Array<'Jump to' | 'Actions'> = ['Jump to', 'Actions'];
  const noMatch = shown.length === 0 && shownDeadlines.length === 0;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      className="fixed inset-0 z-[3000] flex flex-col"
      style={{ background: 'var(--sheet-bg)', color: 'var(--text-primary)', backdropFilter: 'var(--glass-blur)', WebkitBackdropFilter: 'var(--glass-blur)', paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="mx-auto flex w-full max-w-[640px] items-center gap-3 px-4 pb-1 pt-3">
        <div className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full px-4" style={card}>
          <Search size={18} style={{ color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="Search classes, pages, actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={shown[active] ? `cmdk-${shown[active].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[16px] font-semibold outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          {query && (
            <button onClick={() => { setQuery(''); inputRef.current?.focus(); }} aria-label="Clear" className="flex h-6 w-6 items-center justify-center rounded-full border-0" style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}><X size={13} /></button>
          )}
        </div>
        <button onClick={close} className="shrink-0 border-0 bg-transparent p-0 text-[1rem] font-bold" style={{ color: 'var(--accent-text)' }}>Cancel</button>
      </div>

      <div id="cmdk-list" role="listbox" className="mx-auto w-full max-w-[640px] flex-1 overflow-y-auto overscroll-contain px-4 pb-10">
        {noMatch && <div className="px-3 py-12 text-center text-[0.95rem]" style={{ color: 'var(--text-muted)' }}>Nothing matches “{query}”</div>}

        {shownDeadlines.length > 0 && (
          <>
            <div className={head} style={{ color: 'var(--text-muted)' }}>Deadlines</div>
            <div className="overflow-hidden rounded-[20px]" style={card}>
              {shownDeadlines.map((d, i) => {
                const u = urgency(d.due);
                const fg = u === 'red' ? 'var(--danger)' : u === 'amber' ? AMBER : 'var(--text-primary)';
                const bg = u === 'red' ? 'color-mix(in srgb, var(--danger) 16%, transparent)' : u === 'amber' ? 'rgba(245,185,66,0.15)' : 'var(--surface-2)';
                return (
                  <button key={d.id} onClick={() => openDeadline(d)} className="flex w-full items-center gap-3 border-0 bg-transparent px-4 py-3 text-left active:bg-[var(--surface-2)]" style={{ borderTop: i ? '1px solid var(--line)' : 'none' }}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[1rem] font-bold">{d.title}</span>
                      <span className="block truncate text-[0.8rem]" style={{ color: 'var(--text-muted)' }}>{d.course}</span>
                    </span>
                    <span className="shrink-0 rounded-full px-2.5 py-1 text-[0.82rem] font-bold" style={{ background: bg, color: fg, fontFamily: MONO }}>{timeLeft(d.due)}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {groups.map(g => {
          const rows = shown.map((it, idx) => ({ it, idx })).filter(r => r.it.group === g);
          if (!rows.length) return null;
          return (
            <React.Fragment key={g}>
              <div className={head} style={{ color: 'var(--text-muted)' }}>{g}</div>
              <div className="overflow-hidden rounded-[20px]" style={card}>
                {rows.map(({ it, idx }, i) => {
                  const Icon = it.icon;
                  const on = idx === active && !!q;
                  return (
                    <button
                      key={it.id}
                      id={`cmdk-${it.id}`}
                      role="option"
                      aria-selected={on}
                      onMouseMove={() => { if (idx !== active) setActive(idx); }}
                      onClick={() => runItem(it)}
                      className="flex w-full items-center gap-3 border-0 px-4 py-3 text-left active:bg-[var(--surface-2)]"
                      style={{ borderTop: i ? '1px solid var(--line)' : 'none', background: on ? 'var(--surface-2)' : 'transparent', color: 'var(--text-primary)' }}
                    >
                      <Icon size={20} style={{ color: 'var(--accent)' }} className={it.id === 'sync' && syncing ? 'animate-spin' : ''} />
                      <span className="flex-1 text-[1rem] font-semibold">{it.id === 'sync' && syncing ? 'Syncing…' : it.label}</span>
                      {it.keys && <span className="hidden [@media(hover:hover)]:inline-flex"><Kbd>{it.keys}</Kbd></span>}
                      {g === 'Jump to' && <ChevronRight size={16} style={{ color: 'var(--text-muted)', opacity: 0.6 }} />}
                    </button>
                  );
                })}
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>,
    document.body,
  );
};

export default CommandMenu;
