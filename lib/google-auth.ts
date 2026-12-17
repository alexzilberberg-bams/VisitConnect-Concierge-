import { jwtVerify, type JWTVerifyGetKey } from 'jose';

export const googleAdminEmail = 'alex.zilberberg@bamstechnology.com';
export const googleOrigin = 'https://bams-care-platform-prototype.alex-zilberberg.chatgpt.site';
export const googleCallback = googleOrigin + '/api/auth/google/callback';
export const googleFlowCookie = '__Host-visitconnect-google';

export async function verifyGoogleAdmin(token: string, clientId: string, nonce: string, key: JWTVerifyGetKey) {
  const { payload } = await jwtVerify(token, key, {
    algorithms: ['RS256'], issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: clientId, requiredClaims: ['sub', 'iat', 'exp', 'nonce', 'email', 'email_verified'],
    maxTokenAge: '10m',
  });
  if (!nonce || payload.nonce !== nonce || payload.email_verified !== true ||
      typeof payload.email !== 'string' || payload.email.toLowerCase() !== googleAdminEmail ||
      payload.hd !== 'bamstechnology.com' || typeof payload.sub !== 'string' || !payload.sub ||
      (payload.azp !== undefined && payload.azp !== clientId)) throw new Error('Google account is not authorized.');
  return { sub: payload.sub, email: googleAdminEmail, name: 'Alex Zilberberg' };
}

export function flowCookie(token: string, maxAge = 600) {
  return `${googleFlowCookie}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export function flowState(request: Request) {
  const query = new URL(request.url).searchParams.get('state') || '';
  const cookies = request.headers.get('cookie')?.split(';').map(x => x.trim()).filter(x => x.startsWith(googleFlowCookie + '=')) || [];
  if (cookies.length !== 1 || !/^[a-f0-9]{64}$/.test(query) || cookies[0].slice(googleFlowCookie.length + 1) !== query) return null;
  return query;
}
