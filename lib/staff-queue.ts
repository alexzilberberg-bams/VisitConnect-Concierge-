import type { Handoff } from './demo.ts';
import { t } from './i18n.ts';

const searchable = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
export function matchesQueueSearch(row: Handoff, query: string): boolean {
  const terms = searchable(query).split(' ').filter(Boolean);
  const fields = [row.name, row.id, row.assignee, t('en', row.action), t(row.language, row.action)].map(searchable);
  return terms.every(term => fields.some(field => field.includes(term)));
}

// Replace only the saved row; preserve older pages and their continuation cursor.
export type QueueCounts = { total: number; pending: number; inReview: number };
export function applySavedRequest<T extends { requests: Handoff[]; audit: unknown[]; counts?: QueueCounts }>(queue: T, saved: { request: Handoff; audit: T['audit']; counts?: QueueCounts }): T {
  return { ...queue, ...(saved.counts ? { counts: saved.counts } : {}), requests: queue.requests.map(row => row.id === saved.request.id ? saved.request : row), audit: saved.audit };
}
