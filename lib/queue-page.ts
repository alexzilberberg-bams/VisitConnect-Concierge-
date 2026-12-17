export function queuePage(url: URL) {
  const limit = Number(url.searchParams.get('limit') ?? 100);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid page size');
  const raw = url.searchParams.get('cursor');
  let cursor: { createdAt: string; id: string } | null = null;
  if (raw !== null) {
    if (raw.length > 250) throw new Error('Invalid cursor');
    const value = JSON.parse(raw);
    if (!value || typeof value.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt) || !Number.isFinite(Date.parse(value.createdAt)) || typeof value.id !== 'string' || !/^thin-[a-zA-Z0-9-]{16,80}$/.test(value.id)) throw new Error('Invalid cursor');
    cursor = { createdAt: value.createdAt, id: value.id };
  }
  return { limit, cursor };
}
