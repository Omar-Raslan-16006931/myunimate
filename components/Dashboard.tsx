import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Megaphone, X, ChevronRight, Bell, BellOff, Search, GraduationCap, UserCheck, Armchair,
  ListChecks, FileText, Plus, Camera, CheckSquare, Calculator, Dumbbell, Pencil,
} from 'lucide-react';
import { ScheduleEvent, EventColorMap, PeriodDefinition, Announcement } from '../types';
import { getLocalISOString } from '../constants';
import { styles } from '../theme';
import { toast } from 'react-hot-toast';
import { remindersEnabled, enableReminders, disableReminders, syncReminders, reminderSupport } from '../services/notifications';
import { getPortalSummary, getCachedPortalSummary, PortalSummary } from '../services/portal';
import { readProjectsCache, loadProjects, ProjectsData, timeLeft, urgency } from '../services/projects';
import { requestOpenMilestone, openQuickSearch } from '../lib/deeplink';

interface DashboardProps {
  events: ScheduleEvent[];
  eventColors: EventColorMap;
  onNavigate: (view: any) => void;
  onEventClick: (event: ScheduleEvent) => void;
  onAddEventClick: () => void;
  onSmartImportClick: () => void;
  periods: PeriodDefinition[];
  announcement: Announcement | null;
  username?: string;
  /** Kept so existing callers still compile: sync now lives in the quick search screen. */
  onSync?: () => Promise<boolean>;
}

const EASE = [0.16, 1, 0.3, 1] as const;

export const Dashboard: React.FC<DashboardProps> = ({ events, onNavigate, onEventClick, onAddEventClick, onSmartImportClick, periods, announcement, username }) => {
  const [greeting, setGreeting] = useState('Good Morning');
  const [remindersOn, setRemindersOn] = useState(() => remindersEnabled());
  const [portal, setPortal] = useState<PortalSummary | null>(() => getCachedPortalSummary()); // last known numbers show at once, fresh ones replace them
  const [proj, setProj] = useState<ProjectsData | null>(() => readProjectsCache());

  useEffect(() => {
    let alive = true;
    getPortalSummary().then(p => { if (alive) setPortal(p); });
    loadProjects().then(d => { if (alive) setProj(d); }).catch(() => { /* offline: the saved copy stays */ });
    return () => { alive = false; };
  }, []);

  const toggleReminders = async () => {
    if (remindersOn) {
      await disableReminders();
      setRemindersOn(false);
      toast('Class reminders off');
      return;
    }
    const result = await enableReminders();
    if (result === 'granted') {
      setRemindersOn(true);
      await syncReminders(events);
      toast.success(reminderSupport() === 'native'
        ? 'Reminders on: 15 min before each class'
        : 'Reminders on while the app is open');
    } else if (result === 'denied') {
      toast.error('Notifications are blocked. Allow them in iOS Settings.');
    } else {
      toast.error('Notifications are not available here.');
    }
  };
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [noteFocus, setNoteFocus] = useState(false);
  const [currentDate, setCurrentDate] = useState('');
  const [dismissedAnnouncementId, setDismissedAnnouncementId] = useState(() => localStorage.getItem('dismissed_announcement_id'));
  const [quickNotes, setQuickNotes] = useState(() => localStorage.getItem('quick_notes') || '');

  const handleNotesChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setQuickNotes(val);
    localStorage.setItem('quick_notes', val);
  };

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      const hours = now.getHours();
      if (hours >= 18) setGreeting('Good Evening');
      else if (hours >= 12) setGreeting('Good Afternoon');
      else setGreeting('Good Morning');
      setNowTick(now.getTime());
      setCurrentDate(now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));
    };
    tick();
    const timer = setInterval(tick, 60000);
    return () => clearInterval(timer);
  }, []);

  const to12h = (time24: string) => {
    if (!time24) return '';
    const [h, m] = time24.split(':').map(Number);
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${m.toString().padStart(2, '0')} ${period}`;
  };

  const getEndTime = (start: string, duration: number) => {
    if (!start || typeof start !== 'string' || !start.includes(':')) return '00:00';
    try {
      const [h, m] = start.split(':').map(Number);
      if (isNaN(h) || isNaN(m)) return '00:00';
      const d = new Date();
      d.setHours(h, m, 0, 0);
      d.setMinutes(d.getMinutes() + (duration || 0));
      return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '00:00';
    }
  };

  const getSlotName = (startTime: string) => {
    if (!startTime || typeof startTime !== 'string' || !startTime.includes(':')) return '';
    const strictMatch = periods.find(p => p.startTime === startTime);
    if (strictMatch) return `${strictMatch.label}`;
    try {
      const [h, m] = startTime.split(':').map(Number);
      if (isNaN(h) || isNaN(m)) return '';
      const val = h + m / 60;
      const found = periods.find(p => {
        if (p.isBreak || !p.startVal) return false;
        return Math.abs(val - p.startVal) < 0.01;
      });
      return found ? `${found.label}` : '';
    } catch (e) {
      return '';
    }
  };

  const handleDismissAnnouncement = () => {
    if (announcement) {
      localStorage.setItem('dismissed_announcement_id', announcement.id);
      setDismissedAnnouncementId(announcement.id);
    }
  };

  const showAnnouncement = announcement && announcement.is_active && announcement.id !== dismissedAnnouncementId;

  const now = new Date();
  const todayName = now.toLocaleDateString('en-US', { weekday: 'long' });
  const todayStr = getLocalISOString();
  const currentTimeVal = now.getHours() + now.getMinutes() / 60;

  const todayEvents = events
    .filter(e => (e.isRecurring ? e.dayOfWeek === todayName : e.date === todayStr))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  const currentEvent = todayEvents.find(e => {
    if (!e.startTime || typeof e.startTime !== 'string' || !e.startTime.includes(':')) return false;
    const [h, m] = e.startTime.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return false;
    const startVal = h + m / 60;
    const endVal = startVal + ((e.durationMinutes || 0) / 60);
    return currentTimeVal >= startVal && currentTimeVal < endVal;
  });

  const nextEvent = todayEvents.find(e => {
    if (!e.startTime || typeof e.startTime !== 'string' || !e.startTime.includes(':')) return false;
    const [h, m] = e.startTime.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return false;
    const startVal = h + m / 60;
    return startVal > currentTimeVal;
  });

  // the next class that starts after now, looking up to a week ahead (used when today has nothing left)
  const nextOverall = (() => {
    const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const nowHHMM = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    for (let d = 0; d < 8; d++) {
      const day = new Date(now); day.setDate(day.getDate() + d);
      const iso = getLocalISOString(day), name = names[day.getDay()];
      const list = events
        .filter(e => e.startTime && (e.isRecurring ? e.dayOfWeek === name : e.date === iso))
        .filter(e => d > 0 || e.startTime > nowHHMM)
        .sort((a, b) => a.startTime.localeCompare(b.startTime));
      if (list[0]) {
        const when = d === 0 ? '' : d === 1 ? 'Tomorrow' : day.toLocaleDateString('en-US', { weekday: 'long' });
        return { event: list[0], when };
      }
    }
    return null;
  })();

  const mainCardEvent = currentEvent || nextEvent;
  const isHappeningNow = !!currentEvent;

  // what is coming up: tests from the schedule and project deadlines, nearest first
  const comingUp = useMemo(() => {
    type Item = { id: string; at: number; title: string; sub: string; icon: 'project' | 'test'; due?: string; open: () => void };
    const items: Item[] = [];
    const t = nowTick;
    events
      .filter(e => e.type === 'quiz' || e.type === 'assignment' || e.type === 'exam')
      .forEach(e => {
        const date = e.date || todayStr;
        const [h, m] = (e.startTime || '0:0').split(':').map(Number);
        const [y, mo, d] = date.split('-').map(Number);
        const at = new Date(y, (mo || 1) - 1, d || 1, h || 0, m || 0).getTime();
        if (!(at > t)) return;
        items.push({
          id: `e-${e.id}`, at, icon: 'test',
          title: `${e.type.charAt(0).toUpperCase()}${e.type.slice(1)}${e.code ? ` · ${e.code}` : ''}`,
          sub: [e.title, [e.location, to12h(e.startTime)].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
          open: () => onEventClick(e),
        });
      });
    if (proj) {
      const byId = new Map(proj.projects.map(p => [p.id, p]));
      proj.milestones.forEach(ms => {
        const p = byId.get(ms.project_id);
        if (!p || p.archived || ms.hidden || ms.cancelled) return;
        if (proj.progress[ms.id]?.submitted) return;
        const at = new Date(ms.due_at).getTime();
        if (!(at > t)) return;
        const d = new Date(ms.due_at);
        items.push({
          id: `m-${ms.id}`, at, icon: 'project', due: ms.due_at,
          title: ms.title,
          sub: `${p.course_name || p.title} · ${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`,
          open: () => { onNavigate('projects'); requestOpenMilestone(ms.project_id, ms.id); },
        });
      });
    }
    return items.sort((a, b) => a.at - b.at).slice(0, 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, proj, nowTick, todayStr]);

  const fadeUp = {
    hidden: { opacity: 0, y: 10 },
    show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: EASE } },
  };

  // ── helpers for the redesigned home ──────────────────────────────────────
  const toVal = (t: string) => {
    const [h, m] = (t || '0:0').split(':').map(Number);
    return (h || 0) + (m || 0) / 60;
  };
  const fmtMins = (mins: number) => {
    const m = Math.max(1, Math.round(mins));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  };
  const eventStatus = (e: ScheduleEvent): 'done' | 'now' | 'next' | 'later' => {
    const start = toVal(e.startTime), end = start + (e.durationMinutes || 0) / 60;
    if (currentTimeVal >= end) return 'done';
    if (currentTimeVal >= start) return 'now';
    return nextEvent && e.id === nextEvent.id ? 'next' : 'later';
  };

  const sectionTitle = 'm-0 text-[0.72rem] font-bold uppercase tracking-[0.08em]';
  const glassFx: React.CSSProperties = { backdropFilter: 'var(--glass-blur)', WebkitBackdropFilter: 'var(--glass-blur)', boxShadow: 'var(--glass-shadow)' };
  const cardStyle: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--line)', ...glassFx };

  // ── Hero: the current / next class ───────────────────────────────────────
  const renderHero = () => {
    const event = mainCardEvent;
    if (!event) {
      const nx = nextOverall;
      const title = todayEvents.length ? "You're done for today" : 'No classes today';
      return (
        <motion.div
          variants={fadeUp}
          whileTap={nx ? { scale: 0.985 } : undefined}
          onClick={nx ? () => onEventClick(nx.event) : undefined}
          className={`rounded-[22px] px-4 py-4 ${nx ? 'cursor-pointer' : ''}`}
          style={cardStyle}
        >
          <div className="text-[1.15rem] font-extrabold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>{title}</div>
          {nx ? (
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className={sectionTitle} style={{ color: 'var(--text-muted)' }}>Next class</div>
                <div className="mt-0.5 truncate text-[0.92rem] font-bold" style={{ color: 'var(--text-primary)' }}>{nx.event.title}</div>
                <div className="text-[0.78rem] font-semibold" style={{ color: 'var(--accent-text)' }}>
                  {[nx.when, to12h(nx.event.startTime)].filter(Boolean).join(' · ')}
                </div>
              </div>
              <ChevronRight size={18} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
            </div>
          ) : (
            <div className="mt-0.5 text-[0.85rem]" style={{ color: 'var(--text-muted)' }}>Nothing coming up this week.</div>
          )}
        </motion.div>
      );
    }
    const start = toVal(event.startTime);
    const dur = (event.durationMinutes || 0) / 60;
    const progress = isHappeningNow && dur > 0 ? Math.min(1, Math.max(0, (currentTimeVal - start) / dur)) : 0;
    const timing = isHappeningNow
      ? `${fmtMins((start + dur - currentTimeVal) * 60)} left`
      : `in ${fmtMins((start - currentTimeVal) * 60)}`;
    const slotName = getSlotName(event.startTime);

    return (
      <motion.div
        variants={fadeUp}
        whileTap={{ scale: 0.985 }}
        onClick={() => onEventClick(event)}
        className="rounded-[22px] px-4 pt-3.5 pb-4 cursor-pointer"
        style={{ background: 'var(--hero-bg)', color: 'var(--hero-ink, var(--on-accent))', border: '1px solid var(--line)', ...glassFx }}
      >
        <div className="flex items-center justify-between text-[0.72rem] font-extrabold uppercase tracking-[0.08em]">
          <span className="flex items-center gap-1.5" style={{ color: isHappeningNow ? 'var(--hero-live)' : 'var(--hero-sub)' }}>
            {isHappeningNow && (
              <span className="relative inline-flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping" style={{ background: 'var(--hero-live)' }} />
                <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: 'var(--hero-live)' }} />
              </span>
            )}
            {isHappeningNow ? 'Happening now' : 'Up next'}
          </span>
          <span style={{ color: 'var(--hero-progress)' }}>{timing}</span>
        </div>
        <h2 className="mt-2 mb-0 font-extrabold" style={{ fontSize: '1.45rem', lineHeight: 1.12, letterSpacing: '-0.02em', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {event.title}
        </h2>
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-[0.82rem] font-bold" style={{ color: 'var(--hero-sub)' }}>
            {[slotName, `${to12h(event.startTime)} – ${to12h(getEndTime(event.startTime, event.durationMinutes))}`].filter(Boolean).join('  ·  ')}
          </span>
          {event.location && (
            <span
              className="shrink-0 rounded-full px-2.5 py-1 text-[0.85rem] font-extrabold"
              style={{ background: 'color-mix(in srgb, var(--hero-ink) 14%, transparent)', border: '1px solid color-mix(in srgb, var(--hero-ink) 22%, transparent)' }}
            >
              {event.location}
            </span>
          )}
        </div>
        {isHappeningNow && (
          <div className="mt-3 h-1.5 rounded-full overflow-hidden" style={{ background: 'color-mix(in srgb, var(--hero-progress) 18%, transparent)' }}>
            <div className="h-full rounded-full" style={{ width: `${progress * 100}%`, background: 'var(--hero-progress)', boxShadow: '0 0 10px color-mix(in srgb, var(--hero-progress) 55%, transparent)' }} />
          </div>
        )}
      </motion.div>
    );
  };

  const headerBtn = 'relative flex items-center justify-center w-11 h-11 rounded-full border-0';
  const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
  const AMBER = '#f5b942';
  const BLUE = '#6ea8ff';
  const blockTitle = 'm-0 text-[1.1rem] font-bold tracking-[-0.01em]';

  const tiles = [
    { view: 'portal_grades', label: 'Grades', Icon: GraduationCap, color: 'var(--accent)', accent: !!portal?.newGrades,
      text: !portal ? '' : !portal.connected ? 'Connect' : portal.newGrades ? `${portal.newGrades} new` : 'No new' },
    { view: 'attendance', label: 'Absences', Icon: UserCheck, color: AMBER, accent: false,
      text: !portal ? '' : !portal.connected ? 'Connect' : portal.absences ? `${portal.absences} total` : 'None' },
    { view: 'exam_seats', label: 'Exam seats', Icon: Armchair, color: BLUE, accent: false,
      text: !portal ? '' : !portal.connected ? 'Connect' : portal.examSeats ? `${portal.examSeats} booked` : 'None yet' },
  ] as const;

  const quick = [
    { label: 'Add', Icon: Plus, run: onAddEventClick },
    { label: 'Import', Icon: Camera, run: onSmartImportClick },
    { label: 'To-Do', Icon: CheckSquare, run: () => onNavigate('todo') },
    { label: 'Calc', Icon: Calculator, run: () => onNavigate('grades') },
    { label: 'Gym', Icon: Dumbbell, run: () => onNavigate('gym') },
  ];

  return (
    <div style={styles.scrollableContent} className="custom-scrollbar">
      <motion.div initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.03 } } }} className="max-w-3xl mx-auto w-full">

        {/* Announcement */}
        <AnimatePresence>
          {showAnnouncement && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mb-3 rounded-[16px] px-3 py-2.5 flex items-start justify-between gap-2"
              style={cardStyle}
            >
              <div className="flex gap-2.5">
                <Megaphone size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <p className="m-0 text-[0.82rem] font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>{announcement!.message}</p>
              </div>
              <button onClick={handleDismissAnnouncement} aria-label="Dismiss" className="shrink-0 flex items-center justify-center w-7 h-7 rounded-full border-0 hit" style={{ background: 'var(--surface-2)', color: 'var(--text-primary)' }}><X size={13} /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header: date, greeting, search, reminders */}
        <motion.div variants={fadeUp} className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[0.85rem] font-bold" style={{ color: 'var(--accent-text)' }}>{currentDate}</div>
            <h1 className="m-0 mt-0.5 font-extrabold" style={{ fontSize: '1.7rem', lineHeight: 1.1, overflowWrap: 'anywhere', letterSpacing: '-0.03em', color: 'var(--text-primary)' }}>
              {greeting}, {username || 'Student'}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-2 pt-0.5">
            <motion.button whileTap={{ scale: 0.92 }} onClick={openQuickSearch} aria-label="Search" className={headerBtn} style={{ ...cardStyle, color: 'var(--text-primary)' }}>
              <Search size={19} />
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.92 }}
              onClick={toggleReminders}
              aria-label={remindersOn ? 'Turn class reminders off' : 'Turn class reminders on'}
              aria-pressed={remindersOn}
              className={headerBtn}
              style={{ ...cardStyle, color: remindersOn ? 'var(--text-primary)' : 'var(--text-muted)' }}
            >
              {remindersOn ? <Bell size={19} /> : <BellOff size={19} />}
              {remindersOn && <span className="absolute right-[9px] top-[9px] h-2.5 w-2.5 rounded-full" style={{ background: 'var(--accent)' }} />}
            </motion.button>
          </div>
        </motion.div>

        <div className="flex flex-col gap-3.5">
          {renderHero()}

          {/* Today's classes (hidden on a free day: the card above already says so) */}
          {todayEvents.length > 0 && (
          <motion.div variants={fadeUp}>
            <div className="flex items-center justify-between mb-1.5 px-1">
              <h3 className={sectionTitle} style={{ color: 'var(--text-muted)' }}>Today</h3>
              <button onClick={() => onNavigate('schedule')} className="flex items-center gap-0.5 bg-transparent border-0 p-0 text-[0.75rem] font-bold" style={{ color: 'var(--accent-text)' }}>
                Week <ChevronRight size={14} />
              </button>
            </div>
            <div className="rounded-[18px] px-3.5" style={cardStyle}>
              {todayEvents.map((e, i) => {
                const st = eventStatus(e);
                return (
                  <div
                    key={e.id}
                    onClick={() => onEventClick(e)}
                    className="flex items-center gap-3 py-2.5 cursor-pointer"
                    style={{ borderTop: i ? '1px solid var(--line)' : 'none', opacity: st === 'done' ? 0.5 : 1 }}
                  >
                    <div className="w-[62px] shrink-0 whitespace-nowrap text-[0.8rem] font-bold" style={{ color: st === 'now' || st === 'next' ? 'var(--accent-text)' : 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                      {to12h(e.startTime)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[0.88rem] font-bold leading-tight truncate" style={{ color: 'var(--text-primary)' }}>{e.title}</div>
                      <div className="text-[0.72rem] mt-0.5 capitalize" style={{ color: 'var(--text-muted)' }}>
                        {[e.type, e.location].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    {(st === 'now' || st === 'next') && (
                      <span className="shrink-0 rounded-full px-2 py-0.5 text-[0.66rem] font-extrabold uppercase tracking-wide" style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}>
                        {st === 'now' ? 'Now' : 'Next'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </motion.div>
          )}

          {/* Portal numbers */}
          <motion.div variants={fadeUp} className="grid grid-cols-3 gap-2.5">
            {tiles.map(t => (
              <motion.button
                key={t.view}
                whileTap={{ scale: 0.97 }}
                onClick={() => onNavigate(t.view)}
                className="flex min-w-0 flex-col items-start gap-2 rounded-[18px] px-3.5 py-3 text-left"
                style={cardStyle}
              >
                <t.Icon size={19} style={{ color: t.color }} />
                <span className="block w-full">
                  <span className="block text-[0.82rem] font-semibold" style={{ color: 'var(--text-muted)' }}>{t.label}</span>
                  <span className="block h-[1.3rem] overflow-hidden truncate text-[1.02rem] font-extrabold leading-[1.3rem]" style={{ color: t.accent ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                    <AnimatePresence initial={false} mode="wait">
                      <motion.span key={portal ? t.text : 'checking'} className="block truncate" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
                        {portal ? t.text : '…'}
                      </motion.span>
                    </AnimatePresence>
                  </span>
                </span>
              </motion.button>
            ))}
          </motion.div>

          {/* Coming up: tests and project deadlines together */}
          {comingUp.length > 0 && (
          <motion.div variants={fadeUp}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className={blockTitle} style={{ color: 'var(--text-muted)' }}>Coming up</h3>
              <button onClick={() => onNavigate('projects')} className="border-0 bg-transparent p-0 text-[0.9rem] font-bold" style={{ color: 'var(--accent-text)' }}>All projects</button>
            </div>
            <div className="overflow-hidden rounded-[20px]" style={cardStyle}>
              {comingUp.map((it, i) => {
                const u = it.due ? urgency(it.due, nowTick) : 'plain';
                const tint = it.icon === 'test' ? BLUE : u === 'plain' ? 'var(--accent)' : u === 'red' ? 'var(--danger)' : AMBER;
                const pill = it.due
                  ? { text: timeLeft(it.due, nowTick), bg: u === 'red' ? 'color-mix(in srgb, var(--danger) 16%, transparent)' : u === 'amber' ? 'rgba(245,185,66,0.15)' : 'var(--surface-2)', fg: u === 'red' ? 'var(--danger)' : u === 'amber' ? AMBER : 'var(--text-primary)' }
                  : { text: new Date(it.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), bg: 'transparent', fg: 'var(--text-muted)' };
                return (
                  <button
                    key={it.id}
                    onClick={it.open}
                    className="flex w-full items-center gap-3 border-0 bg-transparent px-3.5 py-3 text-left transition-colors active:bg-[var(--surface-2)]"
                    style={{ borderTop: i ? '1px solid var(--line)' : 'none' }}
                  >
                    <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px]" style={{ background: `color-mix(in srgb, ${tint} 18%, transparent)`, color: tint }}>
                      {it.icon === 'test' ? <FileText size={18} /> : <ListChecks size={18} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[1rem] font-bold" style={{ color: 'var(--text-primary)' }}>{it.title}</span>
                      <span className="block truncate text-[0.8rem] font-medium" style={{ color: 'var(--text-muted)' }}>{it.sub}</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[0.82rem] font-bold" style={{ background: pill.bg, color: pill.fg, fontFamily: MONO }}>{pill.text}</span>
                  </button>
                );
              })}
            </div>
          </motion.div>
          )}

          {/* Quick actions */}
          <motion.div variants={fadeUp}>
            <h3 className={`${blockTitle} mb-2 px-1`} style={{ color: 'var(--text-muted)' }}>Quick actions</h3>
            <div className="grid grid-cols-5 gap-2">
              {quick.map(q => (
                <motion.button
                  key={q.label}
                  whileTap={{ scale: 0.94 }}
                  onClick={q.run}
                  className="flex h-[66px] flex-col items-center justify-center gap-1.5 rounded-[18px] p-0"
                  style={{ ...cardStyle, color: 'var(--text-primary)' }}
                >
                  <q.Icon size={20} />
                  <span className="text-[0.74rem] font-semibold" style={{ color: 'var(--text-muted)' }}>{q.label}</span>
                </motion.button>
              ))}
            </div>
          </motion.div>

          {/* Quick note */}
          <motion.div variants={fadeUp} className="flex items-start gap-3 rounded-[18px] px-3.5" style={cardStyle}>
            <Pencil size={17} className="mt-[17px] shrink-0" style={{ color: 'var(--text-muted)' }} />
            <textarea
              value={quickNotes}
              onChange={handleNotesChange}
              onFocus={() => setNoteFocus(true)}
              onBlur={() => setNoteFocus(false)}
              placeholder="Quick note"
              aria-label="Quick notes"
              className="block w-full resize-none border-0 bg-transparent py-[14px] text-[16px] leading-snug outline-none transition-[height] duration-200"
              style={{ color: 'var(--text-primary)', fontFamily: 'inherit', height: noteFocus || quickNotes.includes('\n') || quickNotes.length > 34 ? 104 : 52 }}
            />
          </motion.div>
        </div>
      </motion.div>
    </div>
  );
};
