import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, ChevronDown, ChevronRight, ChevronsUpDown, Camera } from 'lucide-react';
import { ScheduleEvent, EventColorMap, EventType, PeriodDefinition, CourseGrade } from '../types';
import { getLocalISOString } from '../constants';
import Sheet, { riseItem, riseParent } from './Sheet';

interface AddEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (event: Partial<ScheduleEvent>, addToGrades?: boolean) => void;
  eventColors: EventColorMap;
  initialData: Partial<ScheduleEvent> | null;
  periods: PeriodDefinition[];
  courses?: CourseGrade[];
  /** Opens the AI import (photo or screenshot of a whole schedule). */
  onImport?: () => void;
}

const WEEK = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const JS_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const DEFAULTS: Partial<ScheduleEvent> = {
  isRecurring: false,
  type: 'lecture',
  durationMinutes: 90,
  startTime: '08:30',
  dayOfWeek: 'Saturday',
};

const to12h = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}`;
};
const minsOf = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// ── small building blocks ──
const field: React.CSSProperties = { background: 'var(--sheet-field)', border: '1px solid var(--line)' };
// 16px+ text so iOS does not zoom in when a field is tapped
const inputBase = 'w-full min-w-0 bg-transparent border-0 outline-none text-[16px] font-semibold';

const Row: React.FC<{ label: string; children: React.ReactNode; first?: boolean }> = ({ label, children, first }) => (
  <div className="flex items-center gap-3 px-3.5 min-h-[50px]" style={first ? undefined : { borderTop: '1px solid var(--line)' }}>
    <span className="shrink-0 text-[15px] font-semibold" style={{ color: 'var(--text-muted)' }}>{label}</span>
    <div className="flex-1 min-w-0 flex justify-end">{children}</div>
  </div>
);

/**
 * A row that opens the phone's own picker: a real <select> sits invisibly on top of the row, so a tap
 * brings up the native iOS list (and the native one on Android / desktop).
 */
const Picker: React.FC<{
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[];
  display: React.ReactNode; last?: boolean; label: string;
}> = ({ value, onChange, options, display, last, label }) => (
  <div className="relative" style={last ? undefined : { borderBottom: '1px solid var(--line)' }}>
    <div className="flex min-h-[52px] items-center justify-between gap-3 px-3.5" style={{ color: 'var(--text-primary)' }}>
      <span className="min-w-0 flex-1">{display}</span>
      <ChevronsUpDown size={19} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
    </div>
    <select
      aria-label={label}
      value={value}
      onChange={e => onChange(e.target.value)}
      className="absolute inset-0 h-full w-full cursor-pointer border-0 opacity-0"
      style={{ fontSize: 16, appearance: 'none', WebkitAppearance: 'none' }}
    >
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  </div>
);

const Switch: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    onClick={() => onChange(!on)}
    className="relative h-[30px] w-[50px] shrink-0 rounded-full border-0 p-0 transition-colors duration-200"
    style={{ background: on ? 'var(--cta-bg)' : 'var(--surface-2)' }}
  >
    <motion.span
      className="absolute top-[3px] left-[3px] h-6 w-6 rounded-full bg-white"
      style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.25)' }}
      animate={{ x: on ? 20 : 0 }}
      transition={{ type: 'spring', stiffness: 520, damping: 32 }}
    />
  </button>
);

const AddEventModal: React.FC<AddEventModalProps> = ({ isOpen, onClose, onSave, eventColors, initialData, periods, courses = [], onImport }) => {
  const [formData, setFormData] = useState<Partial<ScheduleEvent>>({ ...DEFAULTS, date: getLocalISOString() });
  const [showCoursePicker, setShowCoursePicker] = useState(false);
  const [addToGrades, setAddToGrades] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // one id per "new class" attempt: every retry of this save sends the same id, so a slow
  // or repeated tap can never create the class twice (the server rejects a second copy)
  const createKey = useRef<string>('');

  const slots = periods.filter(p => !p.isBreak);

  useEffect(() => {
    if (!isOpen) return;
    const next = initialData
      ? { ...DEFAULTS, ...initialData, dayOfWeek: initialData.dayOfWeek || 'Saturday', date: initialData.date || getLocalISOString() }
      : { ...DEFAULTS, date: getLocalISOString() };
    setFormData(next);
    setAddToGrades(false);
    setShowCoursePicker(false);
    setSaveError(null);
    createKey.current = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }, [initialData, isOpen]);

  const set = (patch: Partial<ScheduleEvent>) => setFormData(prev => ({ ...prev, ...patch }));
  const isEdit = !!formData.id;
  const canSave = !!formData.title?.trim() && !isSaving;

  const pickSlot = (p: PeriodDefinition) => set({ startTime: p.startTime, durationMinutes: minsOf(p.endTime) - minsOf(p.startTime) });

  const setDate = (iso: string) => {
    let day = formData.dayOfWeek;
    if (iso) {
      const [y, m, d] = iso.split('-').map(Number);
      day = JS_DAYS[new Date(y, m - 1, d).getDay()];
    }
    set({ date: iso, dayOfWeek: day });
  };

  const setTitle = (val: string) => {
    const match = courses.find(c => c.title === val);
    set({ title: val, ...(match ? { code: match.code } : {}) });
  };

  const save = async () => {
    if (!canSave) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onSave(isEdit ? formData : { ...formData, id: createKey.current }, addToGrades);
    } catch (err: any) {
      setSaveError(err?.message || 'Could not save. Try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const types = Object.keys(eventColors) as EventType[];

  return (
    <Sheet open={isOpen} onClose={onClose} size="tall">
      {/* top bar */}
      <div className="flex shrink-0 items-center justify-between px-4 pb-2.5">
        <button onClick={onClose} className="min-w-[64px] border-0 bg-transparent p-1 text-left text-[16px] font-semibold" style={{ color: 'var(--text-muted)' }}>
          Cancel
        </button>
        <span className="text-[17px] font-extrabold">{isEdit ? 'Edit class' : 'New class'}</span>
        <motion.button
          whileTap={canSave ? { scale: 0.92 } : undefined}
          onClick={save}
          disabled={!canSave}
          className="flex min-w-[64px] justify-end border-0 bg-transparent p-1 text-[16px] font-extrabold disabled:opacity-35"
          style={{ color: 'var(--hero-progress)' }}
        >
          {isSaving ? <Loader2 size={19} className="animate-spin" /> : 'Save'}
        </motion.button>
      </div>

      <motion.div
        className="flex-1 overflow-y-auto overscroll-contain px-4 pb-10"
        variants={riseParent}
        initial="hidden"
        animate="show"
      >
        {/* AI import of a whole schedule */}
        {!isEdit && onImport && (
          <motion.button
            variants={riseItem}
            whileTap={{ scale: 0.985 }}
            onClick={() => { onClose(); onImport(); }}
            className="mt-1 flex w-full items-center gap-3 rounded-[18px] px-3 py-3 text-left"
            style={{ background: 'color-mix(in srgb, var(--accent) 9%, transparent)', border: '1.5px dashed color-mix(in srgb, var(--accent) 55%, transparent)', color: 'var(--text-primary)' }}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]" style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}>
              <Camera size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-extrabold leading-tight">Import whole schedule</span>
              <span className="block text-[13px] font-medium" style={{ color: 'var(--text-muted)' }}>From a photo or screenshot</span>
            </span>
            <ChevronRight size={18} style={{ color: 'var(--text-muted)' }} />
          </motion.button>
        )}

        {/* every week / one date */}
        <motion.div variants={riseItem} className="mt-3 flex rounded-[14px] p-1" style={field} role="tablist" aria-label="Repeat">
          {([['Every week', true], ['One date', false]] as const).map(([label, rec]) => {
            const on = !!formData.isRecurring === rec;
            return (
              <button
                key={label}
                role="tab"
                aria-selected={on}
                onClick={() => set({ isRecurring: rec })}
                className="relative h-10 flex-1 rounded-[11px] border-0 bg-transparent text-[15px] font-bold"
                style={{ color: on ? 'var(--text-primary)' : 'var(--text-muted)' }}
              >
                {on && <motion.span layoutId="repeat-pill" transition={{ type: 'spring', damping: 28, stiffness: 420 }} className="absolute inset-0 rounded-[11px]" style={{ background: 'var(--surface-2)' }} />}
                <span className="relative">{label}</span>
              </button>
            );
          })}
        </motion.div>

        {/* name, code, group, room */}
        <motion.div variants={riseItem} className="mt-3">
          <AnimatePresence initial={false}>
            {showCoursePicker && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <div className="mb-2 max-h-[200px] overflow-y-auto rounded-2xl" style={field}>
                  {courses.map((c, i) => (
                    <button
                      key={c.id ?? i}
                      onClick={() => { set({ title: c.title, code: c.code }); setShowCoursePicker(false); }}
                      className="flex w-full items-center justify-between gap-3 border-0 bg-transparent px-3.5 py-3 text-left"
                      style={{ borderTop: i ? '1px solid var(--line)' : undefined, color: 'var(--text-primary)' }}
                    >
                      <span className="truncate text-[15px] font-bold">{c.title}</span>
                      {c.code && <span className="shrink-0 font-mono text-[13px] font-bold" style={{ color: 'var(--text-muted)' }}>{c.code}</span>}
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="overflow-hidden rounded-2xl" style={field}>
            <div className="flex min-h-[50px] items-center gap-3 px-3.5">
              <span className="w-[64px] shrink-0 text-[15px] font-semibold" style={{ color: 'var(--text-muted)' }}>Title</span>
              <input
                list="course-suggestions"
                className={`${inputBase} flex-1`}
                style={{ color: 'var(--text-primary)' }}
                placeholder="Class name"
                maxLength={60}
                value={formData.title || ''}
                onChange={e => setTitle(e.target.value)}
              />
              {courses.length > 0 && (
                <button
                  onClick={() => setShowCoursePicker(v => !v)}
                  aria-expanded={showCoursePicker}
                  className="flex shrink-0 items-center gap-0.5 rounded-full border-0 px-2.5 py-1 text-[12px] font-extrabold"
                  style={{ background: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent-text)' }}
                >
                  My courses
                  <motion.span animate={{ rotate: showCoursePicker ? 180 : 0 }} className="flex"><ChevronDown size={13} /></motion.span>
                </button>
              )}
              <datalist id="course-suggestions">
                {courses.map((c, i) => <option key={i} value={c.title} />)}
              </datalist>
            </div>
            {([
              ['Code', 'code', 'CSEN 704', 15, true],
              ['Group', 'group', 'Tutorial 7', 15, false],
              ['Room', 'location', 'B4.112', 30, true],
            ] as const).map(([label, key, ph, max, mono]) => (
              <div key={key} className="flex min-h-[50px] items-center gap-3 px-3.5" style={{ borderTop: '1px solid var(--line)' }}>
                <span className="w-[64px] shrink-0 text-[15px] font-semibold" style={{ color: 'var(--text-muted)' }}>{label}</span>
                <input
                  className={`${inputBase} flex-1 ${mono ? 'font-mono' : ''}`}
                  style={{ color: 'var(--text-primary)' }}
                  maxLength={max}
                  placeholder={ph}
                  value={(formData[key] as string) || ''}
                  onChange={e => set({ [key]: e.target.value } as Partial<ScheduleEvent>)}
                />
              </div>
            ))}
            {!isEdit && (
              <Row label="Add to my courses">
                <Switch on={addToGrades} onChange={setAddToGrades} label="Add to my courses" />
              </Row>
            )}
          </div>
        </motion.div>

        {/* day / starts / length */}
        <motion.div variants={riseItem} className="mt-3 grid grid-cols-3 gap-2">
          <div className="relative min-w-0 rounded-2xl px-3 py-2.5" style={field}>
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--text-muted)' }}>{formData.isRecurring ? 'Day' : 'Date'}</div>
            {formData.isRecurring ? (
              <>
                <div className="mt-0.5 truncate text-[17px] font-extrabold">{formData.dayOfWeek}</div>
                <select
                  aria-label="Day"
                  value={formData.dayOfWeek}
                  onChange={e => set({ dayOfWeek: e.target.value })}
                  className="absolute inset-0 h-full w-full cursor-pointer border-0 opacity-0"
                  style={{ fontSize: 16, appearance: 'none', WebkitAppearance: 'none' }}
                >
                  {WEEK.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </>
            ) : (
              <input
                type="date"
                aria-label="Date"
                className={`${inputBase} mt-0.5 !text-[15px] font-extrabold`}
                style={{ color: 'var(--text-primary)', colorScheme: 'dark light', padding: 0 }}
                value={formData.date || ''}
                onChange={e => setDate(e.target.value)}
              />
            )}
          </div>
          <div className="min-w-0 rounded-2xl px-3 py-2.5" style={field}>
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--text-muted)' }}>Starts</div>
            <input
              type="time"
              aria-label="Starts"
              className={`${inputBase} mt-0.5 font-mono !text-[17px] font-extrabold`}
              style={{ color: 'var(--text-primary)', colorScheme: 'dark light', padding: 0 }}
              value={formData.startTime || ''}
              onChange={e => set({ startTime: e.target.value })}
            />
          </div>
          <div className="min-w-0 rounded-2xl px-3 py-2.5" style={field}>
            <div className="text-[12.5px] font-medium" style={{ color: 'var(--text-muted)' }}>Length</div>
            <div className="mt-0.5 flex items-baseline gap-1 font-mono">
              <input
                type="number"
                inputMode="numeric"
                aria-label="Length in minutes"
                min={5}
                step={5}
                className={`${inputBase} !w-[3ch] min-w-0 flex-none !text-[17px] font-extrabold`}
                style={{ color: 'var(--text-primary)', padding: 0, width: `${Math.max(2, String(formData.durationMinutes ?? '').length)}ch` }}
                value={formData.durationMinutes ?? ''}
                onChange={e => set({ durationMinutes: parseInt(e.target.value) || 0 })}
              />
              <span className="text-[15px] font-extrabold">min</span>
            </div>
          </div>
        </motion.div>

        {/* quick pick from the university's own time slots */}
        {slots.length > 0 && (() => {
          const cur = slots.find(p => p.startTime === formData.startTime && formData.durationMinutes === minsOf(p.endTime) - minsOf(p.startTime));
          return (
            <motion.div variants={riseItem} className="mt-2 overflow-hidden rounded-2xl" style={field}>
              <Picker
                last
                label="Time slot"
                value={cur ? cur.id : 'custom'}
                onChange={v => { const p = slots.find(x => x.id === v); if (p) pickSlot(p); }}
                options={[
                  ...slots.map(p => ({ value: p.id, label: `${p.label}  ·  ${to12h(p.startTime)} – ${to12h(p.endTime)}` })),
                  { value: 'custom', label: 'Custom time' },
                ]}
                display={cur ? (
                  <span className="flex items-baseline gap-2">
                    <span className="text-[15px] font-extrabold">{cur.label}</span>
                    <span className="font-mono text-[13px] font-semibold" style={{ color: 'var(--text-muted)' }}>{to12h(cur.startTime)} – {to12h(cur.endTime)}</span>
                  </span>
                ) : (
                  <span className="flex items-baseline gap-2">
                    <span className="text-[15px] font-extrabold">Time slot</span>
                    <span className="text-[13px] font-semibold" style={{ color: 'var(--text-muted)' }}>Custom time</span>
                  </span>
                )}
              />
            </motion.div>
          );
        })()}

        {/* type */}
        <motion.div variants={riseItem} className="hide-scroll -mx-4 mt-3 flex gap-2 overflow-x-auto px-4" role="radiogroup" aria-label="Type">
          {types.map(t => {
            const on = formData.type === t;
            return (
              <motion.button
                key={t}
                role="radio"
                aria-checked={on}
                whileTap={{ scale: 0.94 }}
                onClick={() => set({ type: t })}
                className="flex h-[38px] shrink-0 items-center gap-1.5 rounded-full px-4 text-[15px] font-bold capitalize"
                style={on
                  ? { background: 'var(--text-primary)', color: 'var(--sheet-bg)', border: '1px solid transparent' }
                  : { background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--line)' }}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: eventColors[t] }} />
                {t}
              </motion.button>
            );
          })}
        </motion.div>

        {/* notes */}
        <motion.div variants={riseItem}>
          <div className="mb-1.5 mt-4 px-1.5 text-[13px] font-medium" style={{ color: 'var(--text-muted)' }}>Notes</div>
          <textarea
            className={`${inputBase} block resize-none rounded-2xl px-3.5 py-3 leading-snug`}
            style={{ ...field, color: 'var(--text-primary)', minHeight: 84 }}
            placeholder="Bring laptop, attendance taken"
            value={formData.description || ''}
            onChange={e => set({ description: e.target.value })}
          />
        </motion.div>

        <AnimatePresence>
          {saveError && (
            <motion.div
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              className="mt-4 rounded-2xl px-3.5 py-2.5 text-center text-[14px] font-semibold"
              style={{ background: 'color-mix(in srgb, var(--danger) 12%, transparent)', color: 'var(--danger)' }}
            >
              {saveError}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </Sheet>
  );
};

export default AddEventModal;
