import { TENANT_ID, type D1DatabaseLike } from './platform';
import { tokenHash } from '../passwords';
import { textLinkValid } from '../text-messages';

// The saved request behind a patient's private link (request ID + token), or null when the link is not valid.
export async function requestForPatientLink(db: D1DatabaseLike, requestId: unknown, token: unknown) {
  if (typeof requestId !== 'string' || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = await db.prepare('SELECT data_json AS data FROM intake_requests WHERE id = ? AND tenant_id = ?').bind(requestId, TENANT_ID).first<{ data: string }>();
  const saved = row ? JSON.parse(row.data) : null;
  // The receipt's link, or an unexpired link sent later (each has its own token).
  const presented = tokenHash(token);
  return saved && (saved.onboardingTokenHash === presented || textLinkValid(saved.textLinks, presented)) ? { ...saved, presentedTokenHash: presented } : null;
}
