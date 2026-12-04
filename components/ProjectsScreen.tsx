import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEEPLINK_EVENT, takeOpenMilestone, takeNewProject } from '../lib/deeplink';
import { ArrowLeft, ArrowUpRight, CalendarClock, CalendarPlus, Check, CheckCircle2, EyeOff, Link2, ListChecks, Loader2, MoreHorizontal, Pencil, Plus, Trash2, Upload, Users, X } from 'lucide-react';
import { SkeletonList } from './ui/Skeleton';
import { toast } from 'react-hot-toast';
import { styles } from '../theme';
import Sheet from './Sheet';
import {
  Milestone, Project, ProjectFile, ProjectsData, Task,
  loadProjects, readProjectsCache, saveProgress, openLink, fileUrl,
  saveProject, deleteProject, saveMilestone, deleteMilestone, uploadProjectFile, removeProjectFile, getMilestoneStats,
  timeLeft, urgency, dueText, sizeText, fileKind, addDeadlineToCalendar,
} from '../services/projects';

// ── look (the app's own theme colors) ──
const card: React.CSSProperties = {
  background: 'var(--surface)', border: '1px solid var(--line)',
  backdropFilter: 'var(--glass-blur)', WebkitBackdropFilter: 'var(--glass-blur)', boxShadow: 'var(--glass-shadow)',
};
const field: React.CSSProperties = { background: 'var(--sheet-field)', border: '1px solid var(--line)' };
const muted: React.CSSProperties = { color: 'var(--text-muted)' };
const strong: React.CSSProperties = { color: 'var(--text-primary)' };
const mono: React.CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' };
const label = 'mb-1.5 px-1 text-[11px] font-extrabold uppercase tracking-[0.08em]';
const inputBase = 'w-full min-w-0 bg-transparent border-0 outline-none text-[16px] font-semibold';

const pillStyle = (iso: string, now: number): React.CSSProperties => {
  const u = urgency(iso, now);
  if (u === 'red') return { background: 'color-mix(in srgb, var(--danger) 16%, transparent)', color: 'var(--danger)' };
  if (u === 'amber') return { background: 'rgba(251,191,36,0.15)', color: '#f59e0b' };
  return { background: 'var(--surface-2)', color: 'var(--text-primary)' };
};

const Pill: React.FC<{ style: React.CSSProperties; children: React.ReactNode }> = ({ style, children }) => (
  <span className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold" style={{ ...mono, ...style }}>{children}</span>
);

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label: l }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={l} onClick={() => onChange(!on)}
    className="relative h-[30px] w-[50px] shrink-0 rounded-full border-0 p-0 transition-colors"
    style={{ background: on ? 'var(--cta-bg)' : 'var(--surface-2)' }}>
    <span className="absolute top-[3px] h-6 w-6 rounded-full bg-white transition-all" style={{ left: on ? 23 : 3, boxShadow: '0 2px 6px rgba(0,0,0,0.25)' }} />
  </button>
);

const tasksDone = (tasks: Task[]) => `${tasks.filter(t => t.done).length}/${tasks.length}`;

// ───────────────────────── main screen ─────────────────────────

const ProjectsScreen: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [data, setData] = useState<ProjectsData | null>(() => readProjectsCache());
  const [problem, setProblem] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);        // project shown
  const [msId, setMsId] = useState<string | null>(null);            // milestone tab shown
  const [projectSheet, setProjectSheet] = useState<Project | 'new' | null>(null);
  const [msSheet, setMsSheet] = useState<{ projectId: string; m?: Milestone } | null>(null);
  const [now, setNow] = useState(Date.now());

  const reload = async () => {
    try { setData(await loadProjects()); setProblem(null); }
    catch { setProblem('Could not load projects. Check your connection.'); }
  };
  useEffect(() => {
    reload();
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    const vis = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); reload(); } };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', vis); };
  }, []);

  const projectOf = useMemo(() => new Map((data?.projects ?? []).map(p => [p.id, p])), [data]);
  const live = (m: Milestone) => !m.cancelled && !m.hidden && !projectOf.get(m.project_id)?.archived;

  const upcoming = useMemo(() => (data?.milestones ?? [])
    .filter(m => live(m) && new Date(m.due_at).getTime() > now && !data?.progress[m.id]?.submitted)
    .sort((a, b) => a.due_at.localeCompare(b.due_at)), [data, now]);
  const done = useMemo(() => (data?.milestones ?? [])
    .filter(m => live(m) && (data?.progress[m.id]?.submitted || new Date(m.due_at).getTime() <= now))
    .sort((a, b) => a.due_at.localeCompare(b.due_at)), [data, now]);

  // courses with something due first (nearest deadline on top), finished courses after
  const groups = useMemo(() => {
    const by = new Map<string, { project: Project; open: Milestone[]; closed: Milestone[] }>();
    const get = (m: Milestone) => {
      const project = projectOf.get(m.project_id);
      if (!project) return null;
      if (!by.has(project.id)) by.set(project.id, { project, open: [], closed: [] });
      return by.get(project.id)!;
    };
    upcoming.forEach(m => get(m)?.open.push(m));
    done.forEach(m => get(m)?.closed.push(m));
    return [...by.values()].sort((a, b) => {
      if (a.open.length && b.open.length) return a.open[0].due_at.localeCompare(b.open[0].due_at);
      if (a.open.length !== b.open.length) return a.open.length ? -1 : b.open.length ? 1 : 0;
      const al = a.closed[a.closed.length - 1]?.due_at ?? '', bl = b.closed[b.closed.length - 1]?.due_at ?? '';
      return bl.localeCompare(al);
    });
  }, [upcoming, done, projectOf]);

  const setProgressLocal = (mid: string, patch: Partial<{ submitted: boolean; tasks: Task[]; viewed_at: string | null }>) => {
    setData(d => {
      if (!d) return d;
      const cur = d.progress[mid] ?? { milestone_id: mid, submitted: false, tasks: [], viewed_at: null };
      return { ...d, progress: { ...d.progress, [mid]: { ...cur, ...patch } } };
    });
    saveProgress(mid, patch).then(ok => { if (!ok) toast.error('Could not save. Check your connection.'); });
  };

  const open = (projectId: string, milestoneId?: string) => { setOpenId(projectId); setMsId(milestoneId ?? null); };

  // another screen (quick search, Home) can ask to open a deadline or the new project form
  useEffect(() => {
    const check = () => {
      const t = takeOpenMilestone();
      if (t) { setOpenId(t.projectId); setMsId(t.milestoneId); }
      if (isAdmin && takeNewProject()) setProjectSheet('new');
    };
    check();
    window.addEventListener(DEEPLINK_EVENT, check);
    return () => window.removeEventListener(DEEPLINK_EVENT, check);
  }, [isAdmin]);

  const sheets = (
    <>
      {projectSheet && (
        <ProjectSheet
          project={projectSheet === 'new' ? null : projectSheet}
          onClose={() => setProjectSheet(null)}
          onSaved={(row, deleted) => {
            setProjectSheet(null);
            setData(d => {
              const base = d ?? { projects: [], milestones: [], files: [], progress: {} };
              if (deleted) return { ...base, projects: base.projects.filter(p => p.id !== row.id), milestones: base.milestones.filter(m => m.project_id !== row.id) };
              const others = base.projects.filter(p => p.id !== row.id);
              return { ...base, projects: [row as Project, ...others] };
            });
            if (deleted) setOpenId(null); else open(row.id);
            reload();
          }}
        />
      )}
      {msSheet && (
        <MilestoneSheet
          projectId={msSheet.projectId}
          milestone={msSheet.m ?? null}
          files={(data?.files ?? []).filter(f => f.milestone_id === msSheet.m?.id)}
          allFiles={data?.files ?? []}
          onClose={() => setMsSheet(null)}
          onSaved={(row, uploads) => {
            setMsSheet(null);
            const gone = 'deleted' in row;
            setData(d => {
              if (!d) return d;
              const others = d.milestones.filter(m => m.id !== row.id);
              return { ...d, milestones: gone ? others : [...others, row as Milestone] };
            });
            setMsId(gone ? null : row.id);
            // files go up after the sheet closes; the list refreshes when they are done
            if (uploads) {
              const t = toast.loading('Uploading files…');
              uploads.then(ok => { toast[ok ? 'success' : 'error'](ok ? 'Files uploaded' : 'Some files did not upload', { id: t }); reload(); });
            } else reload();
          }}
        />
      )}
    </>
  );

  if (openId && data) {
    const project = projectOf.get(openId);
    if (project) return (
      <>
        <ProjectView
          project={project} data={data} isAdmin={isAdmin} now={now} msId={msId}
          onPickMs={setMsId} onBack={() => setOpenId(null)}
          onEditProject={() => setProjectSheet(project)}
          onAddMilestone={() => setMsSheet({ projectId: project.id })}
          onEditMilestone={(m) => setMsSheet({ projectId: project.id, m })}
          onProgress={setProgressLocal}
        />
        {sheets}
      </>
    );
  }

  // one card per course: name + count, open milestones with their countdown, finished ones as small chips
  const courseCard = (g: { project: Project; open: Milestone[]; closed: Milestone[] }) => {
    const p = g.project;
    const total = g.open.length + g.closed.length;
    const course = p.course_name || p.title;
    return (
      <section key={p.id} className="mb-3 overflow-hidden rounded-[22px] px-4 pb-3.5 pt-3.5" style={card}>
        <button onClick={() => open(p.id)} className="block w-full border-0 bg-transparent p-0 text-left">
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-[16px] font-extrabold tracking-[-0.01em]" style={strong}>{course}</span>
            <span className="shrink-0 text-[12px] font-bold tnum" style={muted}>{g.closed.length}/{total}</span>
          </span>
          {/* how much of this course's work is behind you */}
          <span className="mt-2 block h-[4px] overflow-hidden rounded-full" style={{ background: 'var(--surface-2)' }} aria-hidden="true">
            <span className="block h-full rounded-full" style={{ width: `${total ? (g.closed.length / total) * 100 : 0}%`, background: 'var(--accent)' }} />
          </span>
        </button>

        {g.open.map(m => {
          const tasks = data?.progress[m.id]?.tasks ?? [];
          return (
            <div key={m.id} className="mt-2.5 flex items-center gap-1.5 rounded-[14px] py-1 pl-3 pr-1" style={{ background: 'var(--sheet-field)' }}>
              <button onClick={() => open(m.project_id, m.id)} className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent py-1.5 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-bold" style={strong}>
                    {m.title}
                    {tasks.length > 0 && <span className="ml-2 text-[12px] font-semibold tnum" style={muted}>{tasksDone(tasks)}</span>}
                  </span>
                  <span className="mt-0.5 block truncate text-[12px] font-semibold tnum" style={muted}>{dueText(m.due_at)}</span>
                </span>
                <Pill style={pillStyle(m.due_at, now)}>{timeLeft(m.due_at, now)}</Pill>
              </button>
              <button onClick={() => addDeadlineToCalendar(m, course).catch(() => toast.error("Couldn't open the calendar."))}
                aria-label={`Add ${m.title} to Calendar`} title="Add to Calendar"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border-0 bg-transparent hit" style={muted}>
                <CalendarPlus size={17} />
              </button>
            </div>
          );
        })}

        {g.closed.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1">
            {g.closed.map(m => {
              const sub = !!data?.progress[m.id]?.submitted;
              return (
                <button key={m.id} onClick={() => open(m.project_id, m.id)} title={sub ? 'Submitted' : 'Closed'}
                  className="flex max-w-full items-center gap-1 border-0 bg-transparent p-0 text-[12.5px] font-semibold"
                  style={{ color: sub ? '#34d399' : 'var(--text-muted)' }}>
                  {sub ? <Check size={12} strokeWidth={3} /> : <X size={12} strokeWidth={3} />}
                  <span className="truncate">{m.title}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div style={styles.scrollableContent} className="custom-scrollbar">
      <div className="mx-auto w-full max-w-3xl page-in">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h1 className="m-0 text-[28px] font-extrabold tracking-tight" style={strong}>Projects</h1>
            <div className="text-[13px]" style={muted}>
              {data ? `${upcoming.length} upcoming${upcoming.filter(m => new Date(m.due_at).getTime() - now < 7 * 864e5).length ? ` · ${upcoming.filter(m => new Date(m.due_at).getTime() - now < 7 * 864e5).length} this week` : ''}` : 'Loading…'}
            </div>
          </div>
          {isAdmin && (
            <button onClick={() => setProjectSheet('new')} aria-label="New project"
              className="flex h-10 w-10 items-center justify-center rounded-[13px] border-0" style={{ background: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
              <Plus size={20} strokeWidth={2.6} />
            </button>
          )}
        </div>

        {problem && <div className="mb-3 rounded-2xl px-3.5 py-2.5 text-[13px] font-semibold" style={{ background: 'color-mix(in srgb, var(--danger) 12%, transparent)', color: 'var(--danger)' }}>{problem}</div>}

        {!data && !problem && <SkeletonList label />}

        {data && !data.projects.length && (
          <div className="rounded-[20px] px-5 py-8 text-center" style={card}>
            <ListChecks size={30} className="mx-auto mb-2" style={muted} />
            <div className="text-[16px] font-bold" style={strong}>No projects yet</div>
            <div className="mt-1 text-[13px]" style={muted}>{isAdmin ? 'Tap + to post the first project.' : 'When a project is posted, it shows up here with its deadlines.'}</div>
          </div>
        )}

        {groups.length > 0 && <div className="mb-4">{groups.map(courseCard)}</div>}

        {data && data.projects.length > 0 && upcoming.length === 0 && (
          <div className="mb-4 rounded-[18px] px-4 py-5 text-center text-[13.5px]" style={{ ...card, ...muted }}>Nothing due right now.</div>
        )}

        {/* admin only: projects that have no deadlines yet, so they can still be opened to add one */}
        {isAdmin && (() => {
          const bare = (data?.projects ?? []).filter(p => !data!.milestones.some(m => m.project_id === p.id && !m.cancelled && !m.hidden));
          return bare.length > 0 && (
            <>
              <div className={label} style={muted}>No deadlines yet</div>
              <div className="mb-4 overflow-hidden rounded-[18px]" style={card}>
                {bare.map((p, i) => (
                  <button key={p.id} onClick={() => open(p.id)} className="flex w-full items-center gap-3 border-0 bg-transparent px-3.5 py-2.5 text-left"
                    style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold" style={strong}>{p.title}</span>
                      <span className="mt-0.5 block truncate text-[11.5px] font-semibold" style={{ ...mono, ...muted }}>{[p.course_code, p.archived ? 'archived' : 'tap to add a milestone'].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          );
        })()}

      </div>
      {sheets}
    </div>
  );
};

// ───────────────────────── one project ─────────────────────────

const ProjectView: React.FC<{
  project: Project; data: ProjectsData; isAdmin: boolean; now: number; msId: string | null;
  onPickMs: (id: string) => void; onBack: () => void; onEditProject: () => void;
  onAddMilestone: () => void; onEditMilestone: (m: Milestone) => void;
  onProgress: (mid: string, patch: Partial<{ submitted: boolean; tasks: Task[]; viewed_at: string | null }>) => void;
}> = ({ project, data, isAdmin, now, msId, onPickMs, onBack, onEditProject, onAddMilestone, onEditMilestone, onProgress }) => {
  const ms = data.milestones.filter(m => m.project_id === project.id && (isAdmin || !m.cancelled)).sort((a, b) => a.due_at.localeCompare(b.due_at));
  // default tab: the next open milestone, else the last one
  const auto = ms.find(m => new Date(m.due_at).getTime() > now && !data.progress[m.id]?.submitted && !m.cancelled) ?? ms[ms.length - 1];
  const m = ms.find(x => x.id === msId) ?? auto;
  const prog = m ? data.progress[m.id] : undefined;
  const files = m ? data.files.filter(f => f.milestone_id === m.id) : [];
  const tasks = prog?.tasks ?? [];
  const [newTask, setNewTask] = useState('');
  const [stats, setStats] = useState<{ viewed: number; submitted: number; total: number } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  // first look counts as "viewed" (for the admin's numbers)
  useEffect(() => {
    if (m && !isAdmin && !prog?.viewed_at) onProgress(m.id, { viewed_at: new Date().toISOString() });
    if (m && isAdmin) { setStats(null); getMilestoneStats(m.id).then(setStats); }
  }, [m?.id]);

  const openFile = async (f: ProjectFile) => {
    setOpening(f.id);
    const url = await fileUrl(f);
    setOpening(null);
    if (url) openLink(url); else toast.error('Could not open the file.');
  };
  const addTask = () => {
    const t = newTask.trim();
    if (!t || !m) return;
    onProgress(m.id, { tasks: [...tasks, { t, done: false }] });
    setNewTask('');
  };
  const past = m ? new Date(m.due_at).getTime() <= now : false;
  const doneCount = tasks.filter(t => t.done).length;
  const tone = m && !past && !m.cancelled ? urgency(m.due_at, now) : 'plain';
  const toneColor = tone === 'red' ? 'var(--danger)' : tone === 'amber' ? '#f59e0b' : 'var(--text-primary)';
  const [adding, setAdding] = useState(false);
  const addToCal = async () => {
    if (!m || adding) return;
    setAdding(true);
    try { await addDeadlineToCalendar(m, project.course_name || project.title); }
    catch { toast.error("Couldn't open the calendar."); }
    finally { setAdding(false); }
  };

  return (
    <div style={styles.scrollableContent} className="custom-scrollbar">
      <div className="mx-auto w-full max-w-3xl page-in">
        {/* header: back, course + project, admin menu */}
        <div className="mb-4 flex items-center gap-3">
          <button onClick={onBack} aria-label="Back" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] hit" style={{ ...card, boxShadow: 'none', ...strong }}><ArrowLeft size={18} /></button>
          <div className="min-w-0 flex-1">
            <h1 className="m-0 truncate text-[20px] font-extrabold leading-tight tracking-[-0.02em]" style={strong}>{project.course_name || project.title}</h1>
            <div className="mt-0.5 flex items-center gap-1.5 truncate text-[12.5px] font-semibold" style={muted}>
              {isAdmin && <span className="rounded-[5px] px-1.5 text-[9.5px] font-extrabold tracking-wide" style={{ background: 'rgba(167,139,250,0.18)', color: '#a78bfa' }}>ADMIN</span>}
              <span className="truncate">{[project.course_name ? project.title : null, project.course_code].filter(Boolean).join(' · ') || 'Project'}</span>
            </div>
          </div>
          {isAdmin && <button onClick={onEditProject} aria-label="Edit project" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] hit" style={{ ...card, boxShadow: 'none', ...strong }}><MoreHorizontal size={18} /></button>}
        </div>

        {project.note && (
          <div className="mb-3 rounded-[16px] px-3.5 py-3 text-[13.5px] leading-[1.5]" style={{ background: 'rgba(96,165,250,0.09)', border: '1px solid rgba(96,165,250,0.2)', ...strong }}>
            <RichText text={project.note} />
          </div>
        )}

        {/* milestone switcher: only when there is more than one */}
        {ms.length > 1 && (
          <div role="tablist" className="mb-3 flex gap-1 overflow-x-auto rounded-[14px] p-1" style={{ ...card, boxShadow: 'none', scrollbarWidth: 'none' }}>
            {ms.map(x => {
              const on = x.id === m?.id;
              const sub = data.progress[x.id]?.submitted;
              return (
                <button key={x.id} role="tab" aria-selected={on} onClick={() => onPickMs(x.id)}
                  className="flex h-9 min-w-[76px] flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[10px] border-0 px-3 text-[13px] font-bold transition-colors"
                  style={on ? { background: 'var(--surface-2)', color: 'var(--text-primary)' } : { background: 'transparent', ...muted, textDecoration: x.cancelled ? 'line-through' : undefined }}>
                  {sub && <Check size={13} strokeWidth={3.2} color="#34d399" />}
                  {x.hidden && <EyeOff size={12} />}
                  <span className="max-w-[120px] truncate">{x.title.split(/\s*[·:-]\s*/)[0]}</span>
                </button>
              );
            })}
          </div>
        )}

        {!m ? (
          <div className="rounded-[20px] px-5 py-8 text-center text-[14px]" style={{ ...card, ...muted }}>
            {isAdmin ? 'No milestones yet.' : 'No deadlines posted yet.'}
            {isAdmin && (
              <button onClick={onAddMilestone} className="mx-auto mt-3 flex h-10 items-center gap-1.5 rounded-[12px] border-0 px-4 text-[14px] font-bold" style={{ background: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
                <Plus size={16} strokeWidth={2.6} /> Add milestone
              </button>
            )}
          </div>
        ) : (
          <>
            {/* hero: the deadline */}
            <section className="rounded-[22px] px-4 pb-4 pt-4" style={{ ...card, background: 'var(--hero-bg, var(--surface))' }}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold" style={muted}>{m.title}</div>
                  {m.cancelled ? (
                    <div className="mt-1 text-[30px] font-extrabold leading-none tracking-[-0.03em]" style={muted}>Cancelled</div>
                  ) : past ? (
                    <div className="mt-1 text-[30px] font-extrabold leading-none tracking-[-0.03em]" style={muted}>Closed</div>
                  ) : (
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="text-[36px] font-extrabold leading-none tracking-[-0.03em] tnum" style={{ color: toneColor }}>{timeLeft(m.due_at, now)}</span>
                      <span className="text-[14px] font-bold" style={muted}>left</span>
                    </div>
                  )}
                </div>
                {prog?.submitted && (
                  <span className="mt-0.5 flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold" style={{ background: 'rgba(52,211,153,0.15)', color: '#34d399' }}>
                    <Check size={13} strokeWidth={3} /> Done
                  </span>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-semibold" style={muted}>
                <span className="flex items-center gap-1.5 tnum"><CalendarClock size={14} /> {dueText(m.due_at)}</span>
                {m.team_size ? <span className="flex items-center gap-1.5"><Users size={14} /> Team of {m.team_size}</span> : null}
              </div>

              {tasks.length > 0 && (
                <div className="mt-3.5 h-[5px] overflow-hidden rounded-full" style={{ background: 'var(--surface-2)' }} aria-hidden="true">
                  <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${(doneCount / tasks.length) * 100}%`, background: 'var(--accent)' }} />
                </div>
              )}

              {!m.cancelled && (
                <div className="mt-4 flex gap-2">
                  {!past && (
                    <button onClick={addToCal} disabled={adding}
                      className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[14px] text-[14px] font-bold"
                      style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', ...strong }}>
                      {adding ? <Loader2 size={16} className="animate-spin" /> : <CalendarPlus size={16} />} Add to Calendar
                    </button>
                  )}
                  {m.submit_link && (
                    <button onClick={() => openLink(m.submit_link!)}
                      className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-[14px] border-0 text-[14px] font-extrabold"
                      style={{ background: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
                      Submit <ArrowUpRight size={16} strokeWidth={2.6} />
                    </button>
                  )}
                </div>
              )}
            </section>

            {m.details && (
              <section className="mt-3 rounded-[20px] px-4 py-3.5 text-[14px] leading-[1.55]" style={{ ...card, color: 'var(--text-primary)' }}>
                <RichText text={m.details} />
              </section>
            )}

            {files.length > 0 && (
              <section className="mt-3 overflow-hidden rounded-[20px]" style={card}>
                {files.map((f, i) => (
                  <button key={f.id} onClick={() => openFile(f)} className="flex w-full items-center gap-3 border-0 bg-transparent px-4 py-3 text-left"
                    style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[9px] font-extrabold"
                      style={{ background: 'color-mix(in srgb, var(--danger) 14%, transparent)', color: 'var(--danger)' }}>{fileKind(f)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-bold" style={strong}>{f.name}</span>
                      {!!f.size && <span className="block text-[12px] font-semibold" style={muted}>{sizeText(f.size)}</span>}
                    </span>
                    {opening === f.id ? <Loader2 size={16} className="animate-spin" style={muted} /> : <ArrowUpRight size={16} style={muted} />}
                  </button>
                ))}
              </section>
            )}

            {/* checklist: your own tasks for this milestone */}
            <section className="mt-3 overflow-hidden rounded-[20px]" style={card}>
              <div className="flex items-center justify-between px-4 pb-1 pt-3">
                <span className="text-[14px] font-extrabold" style={strong}>Checklist</span>
                {tasks.length > 0 && <span className="text-[12.5px] font-bold tnum" style={muted}>{doneCount}/{tasks.length}</span>}
              </div>
              {tasks.map((t, i) => (
                <div key={i} className="flex min-h-[46px] items-center gap-3 px-4" style={{ borderTop: i ? '1px solid var(--line)' : undefined }}>
                  <button role="checkbox" aria-checked={t.done} aria-label={t.t}
                    onClick={() => onProgress(m.id, { tasks: tasks.map((x, j) => j === i ? { ...x, done: !x.done } : x) })}
                    className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full p-0 transition-colors hit"
                    style={t.done ? { background: 'var(--accent)', border: '1.5px solid var(--accent)', color: 'var(--on-accent)' } : { background: 'transparent', border: '1.5px solid var(--line)' }}>
                    {t.done && <Check size={13} strokeWidth={3.2} />}
                  </button>
                  <span className="min-w-0 flex-1 break-words py-2 text-[14.5px]" style={t.done ? { ...muted, textDecoration: 'line-through' } : strong}>{t.t}</span>
                  <button aria-label={`Remove ${t.t}`} onClick={() => onProgress(m.id, { tasks: tasks.filter((_, j) => j !== i) })}
                    className="flex h-8 w-8 items-center justify-center rounded-full border-0 bg-transparent hit" style={muted}><X size={15} /></button>
                </div>
              ))}
              <div className="flex items-center gap-3 px-4" style={{ borderTop: tasks.length ? '1px solid var(--line)' : undefined }}>
                <Plus size={18} style={muted} className="shrink-0" />
                <input value={newTask} onChange={e => setNewTask(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addTask(); }}
                  placeholder="Add a task" maxLength={80} enterKeyHint="done" className={`${inputBase} h-12 font-normal`} style={strong} />
                {newTask.trim() && <button onClick={addTask} className="shrink-0 border-0 bg-transparent text-[14px] font-bold" style={{ color: 'var(--accent-text)' }}>Add</button>}
              </div>
            </section>

            {!m.cancelled && (
              <button onClick={() => onProgress(m.id, { submitted: !prog?.submitted })}
                className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-[16px] text-[15px] font-bold transition-colors"
                style={prog?.submitted
                  ? { background: 'rgba(52,211,153,0.14)', border: '1px solid rgba(52,211,153,0.32)', color: '#34d399' }
                  : { ...card, boxShadow: 'none', ...strong }}>
                <CheckCircle2 size={18} /> {prog?.submitted ? 'Marked as done' : 'Mark as done'}
              </button>
            )}

            {isAdmin && (
              <div className="mt-3 flex items-center gap-2 rounded-[16px] py-1.5 pl-4 pr-1.5" style={{ ...card, boxShadow: 'none' }}>
                <span className="min-w-0 flex-1 truncate text-[12.5px] tnum" style={muted}>
                  {stats ? <><b style={strong}>{stats.viewed}</b> viewed · <b style={strong}>{stats.submitted}</b> done · <b style={strong}>{stats.total}</b> students</> : 'Loading stats…'}
                </span>
                <button onClick={() => onEditMilestone(m)} aria-label="Edit milestone" className="flex h-9 w-9 items-center justify-center rounded-[11px] border-0 hit" style={{ background: 'var(--surface-2)', ...strong }}><Pencil size={15} /></button>
                <button onClick={onAddMilestone} aria-label="Add milestone" className="flex h-9 w-9 items-center justify-center rounded-[11px] border-0 hit" style={{ background: 'var(--surface-2)', color: 'var(--accent-text)' }}><Plus size={16} strokeWidth={2.6} /></button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

/** Text with clickable links; lines that start with "o", "-", "*" or "•" become bullet points. */
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
const linkLabel = (url: string) => url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
const Linked: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split(URL_RE).map((part, i) => {
      if (i % 2 === 0) return part;
      const trail = /[).,;:!?]+$/.exec(part)?.[0] ?? '';
      const url = trail ? part.slice(0, -trail.length) : part;
      const href = /^https?:/i.test(url) ? url : `https://${url}`;
      return (
        <React.Fragment key={i}>
          <a href={href} onClick={e => { e.preventDefault(); openLink(href); }}
            className="break-all font-semibold underline decoration-1 underline-offset-[3px]"
            style={{ color: 'var(--accent-text)', textDecorationColor: 'color-mix(in srgb, var(--accent-text) 45%, transparent)' }}>
            {linkLabel(url)}
          </a>{trail}
        </React.Fragment>
      );
    })}
  </>
);
const RichText: React.FC<{ text: string }> = ({ text }) => (
  <div className="flex flex-col gap-1">
    {text.split('\n').map(l => l.trimEnd()).filter((l, i, all) => l || (i > 0 && all[i - 1])).map((line, i) => {
      const bullet = /^\s*(?:o|-|\*|•|·)\s+(.*)$/.exec(line);
      if (!line) return <div key={i} className="h-1" />;
      return bullet
        ? <div key={i} className="flex gap-2 pl-0.5"><span style={{ color: 'var(--text-muted)' }}>•</span><span className="min-w-0 flex-1 break-words"><Linked text={bullet[1]} /></span></div>
        : <div key={i} className="break-words"><Linked text={line} /></div>;
    })}
  </div>
);

// ───────────────────────── admin sheets ─────────────────────────

const SheetBar: React.FC<{ title: string; onCancel: () => void; onSave: () => void; saving: boolean; canSave: boolean }> = ({ title, onCancel, onSave, saving, canSave }) => (
  <div className="flex shrink-0 items-center justify-between px-4 pb-2.5">
    <button onClick={onCancel} className="min-w-[64px] border-0 bg-transparent p-1 text-left text-[16px] font-semibold" style={muted}>Cancel</button>
    <span className="text-[17px] font-extrabold" style={strong}>{title}</span>
    <button onClick={onSave} disabled={!canSave || saving} className="flex min-w-[64px] justify-end border-0 bg-transparent p-1 text-[16px] font-extrabold disabled:opacity-35" style={{ color: 'var(--hero-progress)' }}>
      {saving ? <Loader2 size={19} className="animate-spin" /> : 'Save'}
    </button>
  </div>
);

const Row: React.FC<{ label: string; first?: boolean; children: React.ReactNode }> = ({ label: l, first, children }) => (
  <div className="flex min-h-[48px] items-center gap-3 px-3.5" style={first ? undefined : { borderTop: '1px solid var(--line)' }}>
    <span className="shrink-0 text-[15px] font-semibold" style={muted}>{l}</span>
    <div className="flex min-w-0 flex-1 justify-end">{children}</div>
  </div>
);

const ProjectSheet: React.FC<{ project: Project | null; onClose: () => void; onSaved: (row: Project | { id: string }, deleted?: boolean) => void }> = ({ project, onClose, onSaved }) => {
  const [f, setF] = useState({ title: project?.title ?? '', course_code: project?.course_code ?? '', course_name: project?.course_name ?? '', note: project?.note ?? '', archived: !!project?.archived });
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const save = async () => {
    setSaving(true);
    try { onSaved(await saveProject({ ...f, id: project?.id })); }
    catch { toast.error('Could not save the project.'); setSaving(false); }
  };
  const del = async () => {
    if (!project) return;
    if (!confirmDel) { setConfirmDel(true); return; }
    setSaving(true);
    try { await deleteProject(project.id); onSaved({ id: project.id }, true); }
    catch { toast.error('Could not delete the project.'); setSaving(false); }
  };
  return (
    <Sheet open onClose={onClose} size="tall">
      <SheetBar title={project ? 'Edit project' : 'New project'} onCancel={onClose} onSave={save} saving={saving} canSave={!!f.title.trim()} />
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-10">
        <div className={`${label} mt-2`} style={muted}>Project</div>
        <div className="overflow-hidden rounded-2xl" style={field}>
          <div className="px-3.5 py-3"><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Project name" maxLength={120} className={`${inputBase} text-[18px] font-extrabold`} style={strong} /></div>
          <Row label="Course code"><input value={f.course_code} onChange={e => setF({ ...f, course_code: e.target.value })} placeholder="CSEN704" maxLength={20} className={`${inputBase} text-right`} style={strong} /></Row>
          <Row label="Course"><input value={f.course_name} onChange={e => setF({ ...f, course_name: e.target.value })} placeholder="Software Construction" maxLength={80} className={`${inputBase} text-right`} style={strong} /></Row>
        </div>
        <div className={`${label} mt-4`} style={muted}>Pinned note</div>
        <div className="overflow-hidden rounded-2xl" style={field}>
          <textarea value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="Shown at the top of the project (changing it alerts everyone)" maxLength={400}
            className={`${inputBase} block min-h-[84px] resize-none px-3.5 py-3 font-medium leading-snug`} style={strong} />
        </div>
        {project && (
          <>
            <div className="mt-4 overflow-hidden rounded-2xl" style={field}>
              <Row label="Archive (hide for students)" first><Toggle on={f.archived} onChange={v => setF({ ...f, archived: v })} label="Archive" /></Row>
            </div>
            <button onClick={del} disabled={saving} className="mt-4 flex h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-extrabold"
              style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)', color: 'var(--danger)' }}>
              <Trash2 size={16} /> {confirmDel ? 'Tap again to delete everything' : 'Delete project'}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
};

const toLocalInput = (iso: string | null) => {
  const d = iso ? new Date(iso) : (() => { const x = new Date(); x.setDate(x.getDate() + 7); x.setHours(23, 59, 0, 0); return x; })();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const MilestoneSheet: React.FC<{
  projectId: string; milestone: Milestone | null; files: ProjectFile[]; allFiles: ProjectFile[];
  onClose: () => void; onSaved: (row: Milestone | { id: string; deleted: true }, uploads?: Promise<boolean>) => void;
}> = ({ projectId, milestone, files, allFiles, onClose, onSaved }) => {
  const [f, setF] = useState({
    title: milestone?.title ?? '', due: toLocalInput(milestone?.due_at ?? null), team_size: milestone?.team_size ? String(milestone.team_size) : '',
    details: milestone?.details ?? '', submit_link: milestone?.submit_link ?? '',
    notify: true, hidden: !!milestone?.hidden, cancelled: !!milestone?.cancelled,
  });
  const [keep, setKeep] = useState<ProjectFile[]>(files);   // files that stay
  const [pending, setPending] = useState<File[]>([]);       // files to upload on Save
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const linkOk = !f.submit_link.trim() || /^https?:\/\/\S+$/i.test(f.submit_link.trim());

  const save = async () => {
    setSaving(true);
    try {
      const row = await saveMilestone({
        id: milestone?.id, project_id: projectId, title: f.title, due_at: new Date(f.due).toISOString(),
        team_size: Number(f.team_size) || null, details: f.details, submit_link: f.submit_link,
        notify: f.notify, hidden: f.hidden, cancelled: f.cancelled,
      });
      const gone = files.filter(x => !keep.some(k => k.id === x.id));
      const work = gone.length || pending.length
        ? (async () => {
            let ok = true;
            for (const g of gone) { try { await removeProjectFile(g); } catch { ok = false; } }
            for (const file of pending) { try { await uploadProjectFile(row.id, file); } catch { ok = false; } }
            return ok;
          })()
        : undefined;
      onSaved(row, work);
    } catch {
      toast.error('Could not save. Check the fields and your connection.');
      setSaving(false);
    }
  };
  const del = async () => {
    if (!milestone) return;
    if (!confirmDel) { setConfirmDel(true); return; }
    setSaving(true);
    try { await deleteMilestone(milestone.id, allFiles); onSaved({ id: milestone.id, deleted: true }); }
    catch { toast.error('Could not delete.'); setSaving(false); }
  };

  return (
    <Sheet open onClose={onClose} size="tall">
      <SheetBar title={milestone ? 'Edit milestone' : 'New milestone'} onCancel={onClose} onSave={save} saving={saving}
        canSave={!!f.title.trim() && !!f.due && linkOk} />
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-10">
        <div className={`${label} mt-2`} style={muted}>Milestone</div>
        <div className="overflow-hidden rounded-2xl" style={field}>
          <div className="px-3.5 py-3"><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="M2 · Implementation" maxLength={120} className={`${inputBase} text-[18px] font-extrabold`} style={strong} /></div>
          <Row label="Due"><input type="datetime-local" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} className={`${inputBase} text-right`} style={{ ...strong, colorScheme: 'dark light' }} /></Row>
          <Row label="Team size"><input type="number" inputMode="numeric" min={1} max={50} value={f.team_size} onChange={e => setF({ ...f, team_size: e.target.value })} placeholder="—" className={`${inputBase} text-right`} style={strong} /></Row>
        </div>

        <div className={`${label} mt-4`} style={muted}>What to do</div>
        <div className="overflow-hidden rounded-2xl" style={field}>
          <textarea value={f.details} onChange={e => setF({ ...f, details: e.target.value })} placeholder={'Short summary of the requirements\n(optional, the files below have the details)'} maxLength={1000}
            className={`${inputBase} block min-h-[84px] resize-none px-3.5 py-3 font-medium leading-snug`} style={strong} />
        </div>

        <div className={`${label} mt-4`} style={muted}>Requirements files</div>
        <div className="overflow-hidden rounded-2xl" style={field}>
          {keep.map((x, i) => (
            <div key={x.id} className="flex items-center gap-2.5 py-2 pl-3 pr-1.5" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg text-[9px] font-bold" style={{ ...mono, background: 'color-mix(in srgb, var(--danger) 15%, transparent)', color: 'var(--danger)' }}>{fileKind(x)}</span>
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-bold" style={strong}>{x.name}</span>
              <span className="text-[12px]" style={muted}>{sizeText(x.size)}</span>
              <button aria-label={`Remove ${x.name}`} onClick={() => setKeep(k => k.filter(y => y.id !== x.id))} className="flex h-9 w-9 items-center justify-center border-0 bg-transparent" style={muted}><X size={15} /></button>
            </div>
          ))}
          {pending.map((x, i) => (
            <div key={`p${i}`} className="flex items-center gap-2.5 py-2 pl-3 pr-1.5" style={keep.length || i ? { borderTop: '1px solid var(--line)' } : undefined}>
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--accent-text)' }}><Upload size={14} /></span>
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-bold" style={strong}>{x.name}</span>
              <span className="text-[12px]" style={muted}>{sizeText(x.size)}</span>
              <button aria-label={`Remove ${x.name}`} onClick={() => setPending(p => p.filter((_, j) => j !== i))} className="flex h-9 w-9 items-center justify-center border-0 bg-transparent" style={muted}><X size={15} /></button>
            </div>
          ))}
          <button onClick={() => picker.current?.click()} className="flex h-[46px] w-full items-center justify-center gap-2 border-0 bg-transparent text-[14.5px] font-extrabold"
            style={{ color: 'var(--accent-text)', borderTop: keep.length || pending.length ? '1px solid var(--line)' : undefined }}>
            <Upload size={16} /> Upload PDF or file
          </button>
          <input ref={picker} type="file" multiple hidden accept=".pdf,.zip,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,image/*"
            onChange={e => {
              const picked = Array.from(e.target.files ?? []);
              const big = picked.filter(x => x.size > 25 * 1024 * 1024);
              if (big.length) toast.error('Files must be under 25 MB.');
              setPending(p => [...p, ...picked.filter(x => x.size <= 25 * 1024 * 1024)]);
              e.target.value = '';
            }} />
        </div>

        <div className={`${label} mt-4`} style={muted}>Submission link</div>
        <div className="flex h-[48px] items-center gap-2.5 rounded-2xl px-3.5" style={{ ...field, borderColor: linkOk ? 'var(--line)' : 'var(--danger)' }}>
          <Link2 size={16} style={{ color: 'var(--accent-text)' }} />
          <input type="url" inputMode="url" value={f.submit_link} onChange={e => setF({ ...f, submit_link: e.target.value })} placeholder="https://… (CMS, Forms, GitHub Classroom)"
            className={`${inputBase} font-medium`} style={strong} />
        </div>

        <div className={`${label} mt-4`} style={muted}>Options</div>
        <div className="overflow-hidden rounded-2xl" style={field}>
          <Row label="Send Bark alert for this save" first><Toggle on={f.notify} onChange={v => setF({ ...f, notify: v })} label="Send alert" /></Row>
          <Row label="Hidden from students"><Toggle on={f.hidden} onChange={v => setF({ ...f, hidden: v })} label="Hidden" /></Row>
          {milestone && <Row label="Cancelled"><Toggle on={f.cancelled} onChange={v => setF({ ...f, cancelled: v })} label="Cancelled" /></Row>}
        </div>

        {milestone && (
          <button onClick={del} disabled={saving} className="mt-4 flex h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-extrabold"
            style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)', color: 'var(--danger)' }}>
            <Trash2 size={16} /> {confirmDel ? 'Tap again to delete' : 'Delete milestone'}
          </button>
        )}
      </div>
    </Sheet>
  );
};

export default ProjectsScreen;
