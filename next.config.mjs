// Security headers for every response. The Content-Security-Policy is report-only until it has been checked
// against the live site in a browser (open the console on the patient, staff and check-in pages); then rename
// the key to "Content-Security-Policy" to enforce it. The other headers are enforced.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const headers = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // Camera is used only by staff QR check-in on this origin.
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Content-Security-Policy-Report-Only', value: csp },
];

// "/" is listed separately because the catch-all pattern does not match the root route.
export default { async headers() { return [{ source: '/', headers }, { source: '/:path*', headers }]; } };
