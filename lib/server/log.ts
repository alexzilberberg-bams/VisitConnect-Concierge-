// Minimal structured error logging. Messages are redacted and truncated, and request bodies, record
// contents and identifiers are never passed in, so logs stay free of patient data and secrets.
const redact = (text: string) => text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\d{4,}/g, '[n]').slice(0, 300);
export function logError(scope: string, error: unknown) {
  const e = error instanceof Error ? error : new Error(String(error));
  console.error(JSON.stringify({ level: 'error', scope, name: e.name, message: redact(e.message) }));
}
export const redactForLog = redact;
