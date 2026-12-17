// Bound both response headers and body reading. An interrupted response does not
// prove that a write failed; callers retain their request/note idempotency keys.
export async function browserJson(url: string, init: RequestInit, timeoutMs = 30_000, fetcher: typeof fetch = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    const result = await response.json().catch(() => null);
    // Preserve authorization denials even when a gateway sends a non-JSON body.
    if (!response.ok) throw Object.assign(new Error(result?.errors?.join(',') || result?.error || 'networkError'), { status: response.status, data: result });
    if (controller.signal.aborted) throw new Error('requestTimeout');
    if (!result) throw new Error('networkError');
    return result;
  } catch (error) {
    if ((error as { status?: number })?.status) throw error;
    if (controller.signal.aborted) throw new Error('requestTimeout');
    throw new Error('networkError');
  } finally { clearTimeout(timer); }
}
