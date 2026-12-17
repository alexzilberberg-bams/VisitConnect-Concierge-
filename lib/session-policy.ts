// Staff sessions end after 8 hours (absolute) or 15 minutes without use (idle), whichever comes first.
export const SESSION_MAX_MS = 8 * 3600_000;
export const IDLE_MS = 15 * 60_000;
// last_seen_at is refreshed at most once a minute to avoid a database write on every request.
export const TOUCH_INTERVAL_MS = 60_000;
export const idleCutoff = (now: number) => new Date(now - IDLE_MS).toISOString();
export const touchBefore = (now: number) => new Date(now - TOUCH_INTERVAL_MS).toISOString();
// A session row with no last_seen_at (created before idle timeout existed) counts as idle.
export const isIdle = (lastSeenAt: string | null | undefined, now: number) => !lastSeenAt || lastSeenAt <= idleCutoff(now);
