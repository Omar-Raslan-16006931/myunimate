// Tiny helpers so one screen can ask another to open something specific.
// The request is parked in sessionStorage (the target screen may not be mounted yet) and an event wakes it up.

const KEY_MS = 'unimate_open_milestone';
const KEY_NEW = 'unimate_new_project';
const EVENT = 'unimate:deeplink';

export const DEEPLINK_EVENT = EVENT;
export const SEARCH_EVENT = 'unimate:search';

const park = (key: string, value: string) => {
  try { sessionStorage.setItem(key, value); } catch { /* private mode: the screen just opens normally */ }
  window.dispatchEvent(new Event(EVENT));
};

/** Open the Projects screen on one deadline. */
export const requestOpenMilestone = (projectId: string, milestoneId: string) => park(KEY_MS, JSON.stringify({ projectId, milestoneId }));
/** Open the Projects screen with the "new project" form (admins). */
export const requestNewProject = () => park(KEY_NEW, '1');

export const takeOpenMilestone = (): { projectId: string; milestoneId: string } | null => {
  try {
    const raw = sessionStorage.getItem(KEY_MS);
    if (!raw) return null;
    sessionStorage.removeItem(KEY_MS);
    const v = JSON.parse(raw);
    return v?.projectId && v?.milestoneId ? v : null;
  } catch { return null; }
};
export const takeNewProject = (): boolean => {
  try {
    if (!sessionStorage.getItem(KEY_NEW)) return false;
    sessionStorage.removeItem(KEY_NEW);
    return true;
  } catch { return false; }
};

/** Ask the quick search screen to open. */
export const openQuickSearch = () => window.dispatchEvent(new Event(SEARCH_EVENT));
