export const MAX_REQUEST_BYTES = 40_000;
export const REQUEST_READ_TIMEOUT_MS = 15_000;

export class RequestBoundaryError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

// This browser endpoint requires an explicit matching origin; it is not an EMR API.
export async function readBrowserJson(request: Request, timeoutMs = REQUEST_READ_TIMEOUT_MS): Promise<Record<string, any>> {
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== new URL(request.url).origin || (site && site !== 'same-origin')) {
    throw new RequestBoundaryError('Invalid origin.', 403);
  }
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestBoundaryError('JSON required.', 415);
  }
  const length = request.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > MAX_REQUEST_BYTES) {
    throw new RequestBoundaryError('Request too large.', 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestBoundaryError('Invalid request.', 400);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RequestBoundaryError('Request timed out. Please retry.', 408)), timeoutMs);
  });
  try {
    await Promise.race([deadline, (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_REQUEST_BYTES) throw new RequestBoundaryError('Request too large.', 413);
        text += decoder.decode(value, { stream: true });
      }
    })()]);
    text += decoder.decode();
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid object');
    return body;
  } catch (error) {
    // Cancellation errors must not hide the original rejection.
    void reader.cancel().catch(() => {});
    if (error instanceof RequestBoundaryError) throw error;
    throw new RequestBoundaryError('Invalid request.', 400);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
