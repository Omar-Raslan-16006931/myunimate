import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, MapPin, Plus, Brain, ChevronDown, Trash2, Download, MoreHorizontal } from 'lucide-react';
import { ScheduleEvent, EventColorMap, ScheduleProfile, PeriodDefinition } from '../types';
import { getLocalISOString } from '../constants';
import { theme, styles } from '../theme';
import SyncCalendarModal from './SyncCalendarModal';

/**
 * Schedule: a vertical day timeline (Apple Calendar style).
 * - A week strip on top. Tap a day, or just swipe the timeline left and right.
 * - Swiping is a native scroll-snap row, so it has the real iOS momentum and rubber band.
 * - Pinch (or double-tap) to zoom the hours. The time under your fingers stays put.
 * - A live line shows the current time on today.
 * Days are laid out in a 3 week window that quietly re-centres, so you can keep swiping forever.
 */

interface ScheduleProps {
  events: ScheduleEvent[];
  profiles: ScheduleProfile[];
  activeProfileId: string;
  eventColors: EventColorMap;
  onProfileChange: (id: string) => void;
  onAddEventClick: () => void;
  onSmartImportClick: () => void;
  onClearScheduleClick: () => void;
  onEventClick: (event: ScheduleEvent) => void;
  /** Kept so existing callers still compile (drag to move was mouse-only and is gone). */
  onUpdateEvent?: (event: Partial<ScheduleEvent>) => void;
  periods: PeriodDefinition[];
}

const WINDOW_DAYS = 21;          // three academic weeks, always starting on a Saturday
const MIDDLE_START = 7;          // index of the first day of the middle week
const GUTTER = 46;               // width of the hour labels
const TOP_PAD = 14;
const MIN_H = 40, MAX_H = 150, DEFAULT_H = 64;
const H_KEY = 'sched_hour_h';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const addDays = (d: Date, n: number) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const startOfDay = (d: Date) => { const r = new Date(d); r.setHours(0, 0, 0, 0); return r; };
/** The Saturday that starts the academic week containing d. */
const weekStartSat = (d: Date) => { const r = startOfDay(d); r.setDate(r.getDate() - ((r.getDay() + 1) % 7)); return r; };
const dayDiff = (a: Date, b: Date) => Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / 86400000);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const toVal = (t?: string) => {
  if (!t || !t.includes(':')) return NaN;
  const [h, m] = t.split(':').map(Number);
  return h + m / 60;
};
const range12 = (start: string, mins: number) => {
  const s = toVal(start); if (Number.isNaN(s)) return '';
  const e = s + (mins || 0) / 60;
  const f = (v: number) => { const h = Math.floor(v) % 24, m = Math.round((v - Math.floor(v)) * 60); return { t: `${h % 12 || 12}:${String(m).padStart(2, '0')}`, ap: h >= 12 ? 'PM' : 'AM' }; };
  const a = f(s), b = f(e);
  return a.ap === b.ap ? `${a.t} – ${b.t} ${b.ap}` : `${a.t} ${a.ap} – ${b.t} ${b.ap}`;
};
const hourLabel = (h: number) => `${h % 12 || 12} ${h % 24 >= 12 ? 'PM' : 'AM'}`;
const fmtShort = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

interface Placed { ev: ScheduleEvent; s: number; e: number; col: number; cols: number }

/** Put overlapping events side by side, like Apple Calendar. */
const layoutDay = (list: ScheduleEvent[]): Placed[] => {
  const items = list
    .map(ev => { const s = toVal(ev.startTime); return { ev, s, e: s + Math.max(ev.durationMinutes || 50, 20) / 60 }; })
    .filter(i => !Number.isNaN(i.s))
    .sort((a, b) => a.s - b.s || b.e - a.e);
  const out: Placed[] = [];
  let cluster: { ev: ScheduleEvent; s: number; e: number; col: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    if (!cluster.length) return;
    const ends: number[] = [];
    cluster.forEach(it => {
      let c = ends.findIndex(end => end <= it.s + 1e-6);
      if (c < 0) { c = ends.length; ends.push(it.e); } else ends[c] = it.e;
      it.col = c;
    });
    cluster.forEach(it => out.push({ ...it, cols: ends.length }));
    cluster = [];
  };
  items.forEach(it => {
    if (cluster.length && it.s >= clusterEnd - 1e-6) { flush(); clusterEnd = -1; }
    cluster.push({ ...it, col: 0 });
    clusterEnd = Math.max(clusterEnd, it.e);
  });
  flush();
  return out;
};

const Schedule: React.FC<ScheduleProps> = ({
  events, profiles, activeProfileId, eventColors, onProfileChange,
  onAddEventClick, onSmartImportClick, onClearScheduleClick, onEventClick, periods,
}) => {
  const reduced = !!useReducedMotion();
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // ── which days are on screen ──
  const [base, setBase] = useState<Date>(() => addDays(weekStartSat(new Date()), -7));
  const [sel, setSel] = useState<number>(() => MIDDLE_START + dayDiff(new Date(), weekStartSat(new Date())));
  const selRef = useRef(sel);
  const baseRef = useRef(base);
  baseRef.current = base;
  const rowRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const idleTimer = useRef<number | undefined>(undefined);
  const rafRef = useRef<number | undefined>(undefined);
  const weekDir = useRef(1);

  const selDate = addDays(base, sel);
  const today = startOfDay(new Date());
  const isTodaySel = dayDiff(selDate, today) === 0;

  // ── hours and zoom ──
  const [hourH, setHourH] = useState<number>(() => {
    try { const v = Number(localStorage.getItem(H_KEY)); return v >= MIN_H && v <= MAX_H ? v : DEFAULT_H; } catch { return DEFAULT_H; }
  });
  const hRef = useRef(hourH);
  const anchor = useRef<{ hour: number; midY: number } | null>(null);
  const zoomRaf = useRef<number | undefined>(undefined);
  const persistH = (h: number) => { try { localStorage.setItem(H_KEY, String(Math.round(h))); } catch { /* storage can be blocked */ } };

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(t);
  }, []);

  const profileEvents = useMemo(() => events.filter(e => e.scheduleId === activeProfileId), [events, activeProfileId]);

  const eventsOn = (d: Date) => {
    const iso = getLocalISOString(d), name = WEEKDAY_NAMES[d.getDay()];
    return profileEvents.filter(e => (e.isRecurring ? e.dayOfWeek === name : e.date === iso));
  };

  // the visible hour range comes from the classes and the period times
  const { lo, hi } = useMemo(() => {
    const vals: number[] = [];
    profileEvents.forEach(e => {
      const s = toVal(e.startTime);
      if (!Number.isNaN(s)) { vals.push(s); vals.push(s + (e.durationMinutes || 0) / 60); }
    });
    periods.filter(p => !p.isBreak).forEach(p => { const s = toVal(p.startTime), e = toVal(p.endTime); if (!Number.isNaN(s)) vals.push(s); if (!Number.isNaN(e)) vals.push(e); });
    let a = vals.length ? Math.floor(Math.min(...vals)) : 8;
    let b = vals.length ? Math.ceil(Math.max(...vals)) + 1 : 18;
    a = clamp(a, 0, 22); b = clamp(b, a + 6, 24);
    return { lo: a, hi: b };
  }, [profileEvents, periods]);

  const totalH = (hi - lo) * hourH + TOP_PAD * 2;
  const yOf = (v: number) => TOP_PAD + (v - lo) * hourH;

  // ── horizontal paging ──
  const paneW = () => rowRef.current?.clientWidth || 0;

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (row) row.scrollLeft = selRef.current * row.clientWidth;
  }, [base]);

  useEffect(() => {
    const onResize = () => { const row = rowRef.current; if (row) row.scrollLeft = selRef.current * row.clientWidth; };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => () => {
    window.clearTimeout(idleTimer.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (zoomRaf.current) cancelAnimationFrame(zoomRaf.current);
  }, []);

  const onRowScroll = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = undefined;
      const w = paneW();
      if (!w || !rowRef.current) return;
      const idx = clamp(Math.round(rowRef.current.scrollLeft / w), 0, WINDOW_DAYS - 1);
      if (idx !== selRef.current) { weekDir.current = idx > selRef.current ? 1 : -1; selRef.current = idx; setSel(idx); }
    });
    // when the scrolling stops near an edge, slide the window so there is always room to swipe on
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => {
      const idx = selRef.current;
      if (idx < MIDDLE_START || idx >= MIDDLE_START + 7) {
        const shift = idx < MIDDLE_START ? -7 : 7;
        selRef.current = idx - shift;
        setSel(idx - shift);
        setBase(addDays(baseRef.current, shift));
      }
    }, 140);
  };

  const goToIndex = (idx: number, smooth = true) => {
    const row = rowRef.current; const w = paneW();
    if (!row || !w) return;
    row.scrollTo({ left: idx * w, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  };

  const goToDate = (d: Date) => {
    const idx = dayDiff(d, baseRef.current);
    weekDir.current = idx >= selRef.current ? 1 : -1;
    if (idx >= 0 && idx < WINDOW_DAYS) { goToIndex(idx); return; }
    const nb = addDays(weekStartSat(d), -7);
    const ni = MIDDLE_START + dayDiff(d, weekStartSat(d));
    selRef.current = ni; setSel(ni); setBase(nb);
  };

  // ── first view: scroll to "now" (or the first class of the day) ──
  useLayoutEffect(() => {
    const sc = scrollerRef.current; if (!sc) return;
    const nowV = new Date().getHours() + new Date().getMinutes() / 60;
    const first = layoutDay(eventsOn(selDate))[0]?.s;
    const target = isTodaySel && nowV >= lo && nowV <= hi ? nowV : first ?? lo + 1;
    sc.scrollTop = Math.max(0, yOf(target) - hourH * 0.9);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the time under the fingers fixed while zooming
  useLayoutEffect(() => {
    const a = anchor.current, sc = scrollerRef.current;
    if (a && sc) sc.scrollTop = a.hour * hourH + TOP_PAD - a.midY;
  }, [hourH]);

  const setZoom = (h: number, midY: number, hour: number) => {
    const nh = clamp(h, MIN_H, MAX_H);
    hRef.current = nh;
    anchor.current = { hour, midY };
    setHourH(nh);
  };

  const animateZoom = (target: number, midY: number) => {
    const sc = scrollerRef.current; if (!sc) return;
    if (zoomRaf.current) cancelAnimationFrame(zoomRaf.current);
    const from = hRef.current;
    const hour = (sc.scrollTop + midY - TOP_PAD) / from;
    const t0 = performance.now(), dur = reduced ? 0 : 320;
    const step = (t: number) => {
      const k = dur ? Math.min(1, (t - t0) / dur) : 1;
      const e = 1 - Math.pow(1 - k, 3);
      setZoom(from + (target - from) * e, midY, hour);
      if (k < 1) zoomRaf.current = requestAnimationFrame(step);
      else { anchor.current = null; persistH(hRef.current); }
    };
    zoomRaf.current = requestAnimationFrame(step);
  };

  // pinch with two fingers, or Ctrl + scroll / trackpad pinch on a computer
  useEffect(() => {
    const sc = scrollerRef.current; if (!sc) return;
    let pinch: { d: number; h: number; midY: number; hour: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      if (zoomRaf.current) cancelAnimationFrame(zoomRaf.current);
      const r = sc.getBoundingClientRect();
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
      pinch = { d: dist(e.touches), h: hRef.current, midY, hour: (sc.scrollTop + midY - TOP_PAD) / hRef.current };
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      setZoom(pinch.h * (dist(e.touches) / pinch.d), pinch.midY, pinch.hour);
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2 && pinch) { pinch = null; anchor.current = null; persistH(hRef.current); }
    };
    let wheelTimer: number | undefined;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = sc.getBoundingClientRect();
      const midY = e.clientY - r.top;
      setZoom(hRef.current * Math.exp(-e.deltaY * 0.01), midY, (sc.scrollTop + midY - TOP_PAD) / hRef.current);
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => { anchor.current = null; persistH(hRef.current); }, 160);
    };
    sc.addEventListener('touchstart', onStart, { passive: true });
    sc.addEventListener('touchmove', onMove, { passive: false });
    sc.addEventListener('touchend', onEnd);
    sc.addEventListener('touchcancel', onEnd);
    sc.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      sc.removeEventListener('touchstart', onStart);
      sc.removeEventListener('touchmove', onMove);
      sc.removeEventListener('touchend', onEnd);
      sc.removeEventListener('touchcancel', onEnd);
      sc.removeEventListener('wheel', onWheel);
      window.clearTimeout(wheelTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // double-tap on an empty spot toggles between a compact and a roomy zoom
  const lastTap = useRef(0);
  const onTimelineClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-ev]')) return;
    const t = Date.now();
    if (t - lastTap.current < 300) {
      const sc = scrollerRef.current; if (!sc) return;
      const midY = e.clientY - sc.getBoundingClientRect().top;
      animateZoom(hRef.current < 90 ? 112 : DEFAULT_H, midY);
      lastTap.current = 0;
    } else lastTap.current = t;
  };

  // ── the week strip ──
  const stripStart = weekStartSat(selDate);
  const stripDays = Array.from({ length: 7 }, (_, i) => addDays(stripStart, i));
  const selCount = eventsOn(selDate).length;
  const monthLabel = selDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  // ── export ──
  const handleExportImage = async () => {
    setExporting(true);
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (!exportRef.current) return;
      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(exportRef.current, { backgroundColor: '#0f172a', pixelRatio: 2 });
      const link = document.createElement('a');
      link.download = 'unimate-schedule.png';
      link.href = dataUrl;
      link.click();
    } catch (err) {
      console.error('Export to image failed:', err);
    } finally {
      setExporting(false);
    }
  };

  const colorOf = (ev: ScheduleEvent) => eventColors[ev.type] || '#64748b';

  const renderEvent = (p: Placed, i: number) => {
    const ev = p.ev;
    const c = colorOf(ev);
    const top = yOf(p.s) + 1;
    const h = Math.max((p.e - p.s) * hourH - 3, 20);
    const showTime = h >= 44, showRoom = h >= 62 && !!ev.location, showCode = h >= 88 && !!ev.code;
    const narrow = p.cols > 1;
    return (
      <motion.div
        key={ev.id}
        data-ev
        role="button"
        tabIndex={0}
        aria-label={`${ev.title}, ${range12(ev.startTime, ev.durationMinutes)}${ev.location ? `, ${ev.location}` : ''}`}
        onClick={() => onEventClick(ev)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEventClick(ev); } }}
        initial={reduced ? false : { opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        whileTap={{ scale: 0.97 }}
        transition={{ type: 'spring', damping: 24, stiffness: 320, delay: reduced ? 0 : Math.min(i, 6) * 0.025 }}
        style={{
          position: 'absolute', top, height: h,
          left: `calc(${(p.col / p.cols) * 100}% + 1px)`, width: `calc(${100 / p.cols}% - 3px)`,
          boxSizing: 'border-box', overflow: 'hidden', cursor: 'pointer',
          borderRadius: 9, padding: h < 30 ? '2px 7px' : '5px 8px',
          background: `color-mix(in srgb, ${c} 28%, var(--sheet-bg))`,
          boxShadow: `inset 3px 0 0 ${c}`,
          color: 'var(--text-primary)',
          display: 'flex', flexDirection: 'column', gap: 1,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: narrow ? '0.7rem' : '0.78rem', lineHeight: 1.18, display: '-webkit-box', WebkitLineClamp: h >= 64 ? 2 : 1, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
          {ev.title}
        </div>
        {showTime && (
          <div style={{ fontSize: '0.66rem', fontWeight: 600, color: `color-mix(in srgb, ${c} 65%, var(--text-primary))`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontVariantNumeric: 'tabular-nums' }}>
            {range12(ev.startTime, ev.durationMinutes)}
          </div>
        )}
        {showCode && <div style={{ fontSize: '0.66rem', fontWeight: 600, color: 'var(--text-muted)' }}>{ev.code}</div>}
        {showRoom && (
          <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', gap: 3, fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-muted)', minWidth: 0 }}>
            <MapPin size={10} style={{ flexShrink: 0 }} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.location}</span>
          </div>
        )}
      </motion.div>
    );
  };

  const nowV = now.getHours() + now.getMinutes() / 60;
  const hours = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const circleBtn: React.CSSProperties = { background: 'var(--surface-2)', borderRadius: 10, width: 32, height: 32, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', color: theme.text, cursor: 'pointer' };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '10px 10px calc(86px + env(safe-area-inset-bottom)) 10px', overflow: 'hidden' }}>
      {/* title, profile, actions */}
      <div style={{ ...styles.header, marginBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h1 style={{ ...styles.title, fontSize: '1.5rem', textShadow: 'none' }}>Schedule</h1>
          <div style={{ position: 'relative' }}>
            <select value={activeProfileId} onChange={e => onProfileChange(e.target.value)} aria-label="Schedule profile" style={{ appearance: 'none', background: 'var(--surface-2)', border: '1px solid var(--line)', color: theme.text, fontSize: '0.8rem', padding: '6px 24px 6px 10px', borderRadius: 12, outline: 'none', fontWeight: 600, cursor: 'pointer', backdropFilter: 'blur(10px)' }}>
              {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <ChevronDown size={14} style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', color: theme.textMuted, pointerEvents: 'none' }} />
          </div>
        </div>
        <div style={{ position: 'relative' }}>
          <motion.button
            whileTap={{ scale: 0.9 }}
            onClick={() => setIsActionsMenuOpen(o => !o)}
            aria-label="Actions"
            aria-expanded={isActionsMenuOpen}
            style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '50%', width: 36, height: 36, padding: 0, justifyContent: 'center', display: 'flex', alignItems: 'center', color: 'var(--text-primary)', cursor: 'pointer' }}
          >
            <MoreHorizontal size={18} />
          </motion.button>
          <AnimatePresence>
            {isActionsMenuOpen && (
              <>
                <div className="fixed inset-0 z-[1999]" onClick={() => setIsActionsMenuOpen(false)} />
                <motion.div
                  initial={{ opacity: 0, scale: 0.92, y: -6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.12 } }}
                  transition={{ type: 'spring', damping: 26, stiffness: 420 }}
                  style={{ transformOrigin: 'top right' }}
                  className="absolute right-0 mt-2 w-48 bg-[#06262a] border border-white/10 rounded-xl shadow-2xl z-[2000] overflow-hidden py-1"
                >
                  <button onClick={() => { onAddEventClick(); setIsActionsMenuOpen(false); }} className="w-full px-4 py-3 text-left text-sm font-semibold text-white hover:bg-white/10 flex items-center gap-3 transition-colors"><Plus size={16} className="text-white" /> Add Event</button>
                  <button onClick={() => { onSmartImportClick(); setIsActionsMenuOpen(false); }} className="w-full px-4 py-3 text-left text-sm font-semibold text-white hover:bg-white/10 flex items-center gap-3 transition-colors"><Brain size={16} className="text-teal-400" /> Smart Import</button>
                  <button onClick={() => { setIsSyncModalOpen(true); setIsActionsMenuOpen(false); }} className="w-full px-4 py-3 text-left text-sm font-semibold text-white hover:bg-white/10 flex items-center gap-3 transition-colors"><Download size={16} className="text-emerald-400" /> Export (ICS)</button>
                  <button onClick={() => { handleExportImage(); setIsActionsMenuOpen(false); }} className="w-full px-4 py-3 text-left text-sm font-semibold text-white hover:bg-white/10 flex items-center gap-3 transition-colors"><Download size={16} className="text-blue-400" /> Export (Image)</button>
                  <div className="h-px bg-white/10 my-1"></div>
                  <button onClick={() => { onClearScheduleClick(); setIsActionsMenuOpen(false); }} className="w-full px-4 py-3 text-left text-sm font-semibold text-red-400 hover:bg-white/10 flex items-center gap-3 transition-colors"><Trash2 size={16} /> Clear Schedule</button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* month, day summary, today, week arrows */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, letterSpacing: '-0.01em', color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>{monthLabel}</div>
          <div style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {selDate.toLocaleDateString('en-US', { weekday: 'long' })}, {fmtShort(selDate)} · {selCount === 0 ? 'No classes' : `${selCount} class${selCount === 1 ? '' : 'es'}`}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <AnimatePresence initial={false}>
            {!isTodaySel && (
              <motion.button
                key="today"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                whileTap={{ scale: 0.94 }}
                transition={{ type: 'spring', damping: 24, stiffness: 400 }}
                onClick={() => goToDate(new Date())}
                style={{ background: 'color-mix(in srgb, var(--accent) 18%, transparent)', border: '1px solid color-mix(in srgb, var(--accent) 40%, transparent)', borderRadius: 999, padding: '0 12px', height: 32, color: 'var(--accent-text)', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 700 }}
              >
                Today
              </motion.button>
            )}
          </AnimatePresence>
          <motion.button whileTap={{ scale: 0.9 }} aria-label="Previous week" onClick={() => goToDate(addDays(selDate, -7))} style={circleBtn}><ChevronLeft size={18} /></motion.button>
          <motion.button whileTap={{ scale: 0.9 }} aria-label="Next week" onClick={() => goToDate(addDays(selDate, 7))} style={circleBtn}><ChevronRight size={18} /></motion.button>
        </div>
      </div>

      {/* week strip */}
      <div style={{ position: 'relative', height: 64, marginBottom: 8, flexShrink: 0 }}>
        <AnimatePresence initial={false} mode="popLayout" custom={weekDir.current}>
          <motion.div
            key={getLocalISOString(stripStart)}
            custom={weekDir.current}
            variants={{
              enter: (d: number) => ({ opacity: 0, x: reduced ? 0 : d * 28 }),
              center: { opacity: 1, x: 0 },
              exit: (d: number) => ({ opacity: 0, x: reduced ? 0 : d * -28 }),
            }}
            initial="enter" animate="center" exit="exit"
            transition={{ duration: reduced ? 0 : 0.26, ease: [0.32, 0.72, 0, 1] }}
            style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}
          >
            {stripDays.map(d => {
              const selected = dayDiff(d, selDate) === 0;
              const isToday = dayDiff(d, today) === 0;
              const has = eventsOn(d).length > 0;
              return (
                <button
                  key={d.getTime()}
                  onClick={() => goToDate(d)}
                  aria-label={d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                  aria-pressed={selected}
                  aria-current={isToday ? 'date' : undefined}
                  style={{ background: 'transparent', border: 0, padding: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, cursor: 'pointer', WebkitTapHighlightColor: 'transparent' }}
                >
                  <span style={{ fontSize: '0.64rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: selected || isToday ? 'var(--accent-text)' : 'var(--text-muted)' }}>{d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
                  <span style={{ position: 'relative', width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {selected && (
                      <motion.span layoutId="day-pill" transition={reduced ? { duration: 0 } : { type: 'spring', damping: 26, stiffness: 380 }} style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'var(--accent)' }} />
                    )}
                    <span style={{ position: 'relative', fontSize: '1.02rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: selected ? 'var(--on-accent)' : isToday ? 'var(--accent-text)' : 'var(--text-primary)' }}>{d.getDate()}</span>
                  </span>
                  <span style={{ width: 4, height: 4, borderRadius: '50%', background: has ? (selected ? 'var(--accent)' : 'var(--text-muted)') : 'transparent', opacity: has ? 0.9 : 0 }} />
                </button>
              );
            })}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* the timeline */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', borderRadius: 18, overflow: 'hidden', background: 'var(--grid-bg)', border: '1px solid var(--line)', boxShadow: 'var(--glass-shadow)' }}>
        <div ref={scrollerRef} className="hide-scroll" style={{ height: '100%', overflowY: 'auto', overflowX: 'hidden', overscrollBehaviorY: 'contain', WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}>
          <div style={{ position: 'relative', height: totalH }} onClick={onTimelineClick}>
            {/* hour lines stay put while the days slide over them */}
            {hours.map(h => (
              <React.Fragment key={h}>
                <div aria-hidden style={{ position: 'absolute', left: GUTTER, right: 0, top: yOf(h), height: 1, background: 'var(--line)', opacity: 0.8 }} />
                <div aria-hidden style={{ position: 'absolute', left: 0, width: GUTTER - 8, top: yOf(h), transform: 'translateY(-50%)', textAlign: 'right', fontSize: '0.66rem', fontWeight: 600, color: 'var(--text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                  {h === lo ? '' : hourLabel(h)}
                </div>
                {hourH >= 90 && h < hi && (
                  <div aria-hidden style={{ position: 'absolute', left: GUTTER, right: 0, top: yOf(h + 0.5), height: 0, borderTop: '1px dashed var(--line)', opacity: 0.45 }} />
                )}
              </React.Fragment>
            ))}

            {/* the days: a horizontal, snapping row */}
            <div
              ref={rowRef}
              onScroll={onRowScroll}
              className="hide-scroll"
              style={{ position: 'absolute', left: GUTTER, right: 0, top: 0, bottom: 0, display: 'flex', overflowX: 'auto', overflowY: 'hidden', scrollSnapType: 'x mandatory', overscrollBehaviorX: 'contain', WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y' }}
            >
              {Array.from({ length: WINDOW_DAYS }, (_, i) => {
                const d = addDays(base, i);
                const isToday = dayDiff(d, today) === 0;
                const placed = layoutDay(eventsOn(d));
                return (
                  <div key={d.getTime()} role="group" aria-label={d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} style={{ position: 'relative', flex: '0 0 100%', height: '100%', scrollSnapAlign: 'start', scrollSnapStop: 'always' }}>
                    <div style={{ position: 'absolute', inset: '0 8px 0 4px' }}>
                      {placed.map((p, k) => renderEvent(p, k))}
                      {isToday && nowV >= lo && nowV <= hi && (
                        <div aria-hidden style={{ position: 'absolute', left: -4, right: -8, top: yOf(nowV), height: 2, background: '#ff453a', borderRadius: 2, zIndex: 5, pointerEvents: 'none' }}>
                          <span style={{ position: 'absolute', left: -2, top: -3, width: 8, height: 8, borderRadius: '50%', background: '#ff453a' }} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* a plain week summary, drawn off screen only while exporting the picture */}
      {exporting && (
        <div ref={exportRef} style={{ position: 'fixed', left: -10000, top: 0, width: 720, padding: 24, background: '#0f172a', color: '#fff', fontFamily: 'inherit' }}>
          <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 14 }}>Schedule · {fmtShort(stripStart)} – {fmtShort(addDays(stripStart, 6))}</div>
          {stripDays.map(d => {
            const list = layoutDay(eventsOn(d)).sort((a, b) => a.s - b.s);
            return (
              <div key={d.getTime()} style={{ display: 'flex', gap: 14, padding: '10px 0', borderTop: '1px solid rgba(255,255,255,0.12)' }}>
                <div style={{ width: 86, flexShrink: 0, fontWeight: 800, fontSize: 14 }}>{d.toLocaleDateString('en-US', { weekday: 'short' })}<div style={{ fontWeight: 600, fontSize: 12, opacity: 0.6 }}>{fmtShort(d)}</div></div>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {list.length === 0 && <div style={{ opacity: 0.45, fontSize: 13 }}>No classes</div>}
                  {list.map(p => (
                    <div key={p.ev.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: colorOf(p.ev), flexShrink: 0 }} />
                      <span style={{ width: 150, flexShrink: 0, opacity: 0.7 }}>{range12(p.ev.startTime, p.ev.durationMinutes)}</span>
                      <span style={{ fontWeight: 700 }}>{p.ev.title}</span>
                      {p.ev.location && <span style={{ opacity: 0.6, marginLeft: 'auto' }}>{p.ev.location}</span>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SyncCalendarModal isOpen={isSyncModalOpen} onClose={() => setIsSyncModalOpen(false)} events={events} />
    </div>
  );
};

export default Schedule;
