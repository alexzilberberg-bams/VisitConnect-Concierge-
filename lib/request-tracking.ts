// Every request handled: each patient request gets an owner, a due time and a status the patient can see.
// (Michael Isaacs's Dec 18 feedback and Jeff Nemetz's Dec 16 notes, position A: "every request resolved".)
// Pure rules shared by the server route, the staff queue and the patient's tracking page.

// How long the practice aims to take to handle each kind of request, in hours. These are demo defaults in calendar
// hours; a practice would set its own.
export const RESPONSE_HOURS: Record<string, number> = { schedule: 24, frontdesk: 24, doctorQuestion: 48, refill: 48, referral: 72, records: 120 };
export const MAX_PATIENT_UPDATE = 280;

export type Owner = { id: string; name: string; at: string };
export type PatientUpdate = { text: string; at: string; by: string };
export type Tracked = { action: string; status: string; createdAt: string; dueAt?: string; completedAt?: string | null; assignee: string; owner?: Owner | null; patientUpdate?: PatientUpdate | null };
export type Stage = 'received' | 'in-progress' | 'done';

export function dueAtFor(action: string, createdAt: string): string {
  const hours = RESPONSE_HOURS[action] ?? 24;
  return new Date(Date.parse(createdAt) + hours * 3_600_000).toISOString();
}
/** Due time, falling back to the default for requests saved before due times existed. */
export const dueOf = (r: Pick<Tracked, 'action' | 'createdAt' | 'dueAt'>) => r.dueAt ?? dueAtFor(r.action, r.createdAt);
export const isOpen = (r: Pick<Tracked, 'status'>) => r.status !== 'completed';
export const isOverdue = (r: Pick<Tracked, 'action' | 'createdAt' | 'dueAt' | 'status'>, now = new Date()) => isOpen(r) && Date.parse(dueOf(r)) < now.getTime();
export const stageOf = (r: Pick<Tracked, 'status'>): Stage => (r.status === 'completed' ? 'done' : r.status === 'in-review' ? 'in-progress' : 'received');

/** "Due in 3 h", "Overdue by 2 days" (staff wording, English only). */
export function dueText(r: Pick<Tracked, 'action' | 'createdAt' | 'dueAt' | 'status' | 'completedAt'>, now = new Date()): string {
  if (!isOpen(r)) {
    const closed = r.completedAt ? Date.parse(r.completedAt) : NaN;
    return Number.isFinite(closed) ? (closed <= Date.parse(dueOf(r)) ? 'Closed on time' : 'Closed late') : 'Closed';
  }
  const mins = Math.round((Date.parse(dueOf(r)) - now.getTime()) / 60_000);
  const a = Math.abs(mins);
  const span = a >= 2 * 1440 ? `${Math.round(a / 1440)} days` : a >= 60 ? `${Math.floor(a / 60)} h${a % 60 ? ` ${a % 60} min` : ''}` : `${a} min`;
  return mins >= 0 ? `Due in ${span}` : `Overdue by ${span}`;
}

/** Owner: the signed-in staff member takes it, or it goes back to the team. */
export function readOwnerChange(value: unknown): 'me' | 'none' | null {
  return value === 'me' || value === 'none' ? value : null;
}
/** A short, plain update the patient sees on their tracking page. No clinical detail belongs here. */
export function readPatientUpdate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length <= MAX_PATIENT_UPDATE ? text : null;
}

/** What the patient's tracking page shows. Nothing clinical and no staff notes. */
export function patientView(r: Tracked & { language?: string; practiceName?: string }) {
  const ownerFirst = r.owner?.name ? r.owner.name.trim().split(/\s+/)[0] : null;
  return {
    action: r.action,
    language: r.language ?? 'en',
    practiceName: r.practiceName ?? '',
    createdAt: r.createdAt,
    dueAt: dueOf(r),
    completedAt: r.completedAt ?? null,
    stage: stageOf(r),
    team: r.assignee,
    ownerFirstName: ownerFirst,
    update: r.patientUpdate ? { text: r.patientUpdate.text, at: r.patientUpdate.at } : null,
  };
}
export type PatientView = ReturnType<typeof patientView>;

/** Results: how fast requests are closed and how many meet their due time. */
export function closeStats(rows: Tracked[], now = new Date()) {
  const closed = rows.filter(r => r.status === 'completed' && r.completedAt);
  const hours = closed.map(r => (Date.parse(r.completedAt!) - Date.parse(r.createdAt)) / 3_600_000).filter(h => Number.isFinite(h) && h >= 0);
  const onTime = closed.filter(r => Date.parse(r.completedAt!) <= Date.parse(dueOf(r))).length;
  const open = rows.filter(isOpen);
  return {
    closed: closed.length,
    averageHoursToClose: hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null,
    closedOnTimePercent: closed.length ? Math.round((onTime / closed.length) * 100) : null,
    open: open.length,
    overdue: open.filter(r => isOverdue(r, now)).length,
    unowned: open.filter(r => !r.owner).length,
  };
}
