/**
 * Response headers applied to every response the Worker returns.
 *
 * The policy is deliberately strict, because this is an application that
 * accepts a credential from the browser and forwards it to a paid API. The
 * page must not be able to load third-party script, embed foreign content,
 * or leak its own state through a referrer.
 */

/**
 * The Content-Security-Policy.
 *
 * `default-src 'none'` denies everything by default; each resource the
 * application actually needs is then allowed explicitly. `script-src` has no
 * `'unsafe-inline'` and no `'unsafe-eval'`: the bundle is built, not
 * assembled from inline scripts at runtime.
 *
 * `connect-src 'self'` is what stops the page from being used as a proxy to
 * an arbitrary upstream, and `form-action 'none'` stops it from posting
 * credentials anywhere.
 *
 * Keep this policy in sync with `apps/web/public/_headers`, which applies
 * the same headers to static-asset responses (the page, scripts and styles).
 * The E2E security spec asserts both surfaces carry matching headers.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/** The headers every response carries. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
};

/** Merge the security headers with any response-specific headers. */
export function withSecurityHeaders(headers: Headers): Headers {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return headers;
}
