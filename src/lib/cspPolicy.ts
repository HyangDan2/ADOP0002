/**
 * The Content-Security-Policy ADOP0002 is published with.
 *
 * GitHub Pages cannot send response headers, so the policy travels in a `<meta>`
 * tag that the build injects into `dist/index.html` (never into the dev server,
 * which needs inline scripts for React Fast Refresh).
 *
 * `connect-src` is the one deliberate opening. The AI gateway host is chosen by
 * the user at run time (OpenAI / Anthropic / Gemini / any OpenAI-compatible
 * endpoint), so a closed allow-list would make the app's own BYOK feature
 * impossible. The policy therefore allows `https:` and narrows it in code:
 * the endpoint must be `https` (plain `http` only for loopback), the request
 * goes to exactly the origin the user typed, and a redirect to another origin is
 * refused before any credential could be replayed.
 *
 * What the policy still buys: no inline or third-party script, no `http://`
 * gateway except loopback, no plugin/object/embed, no form submission, no
 * framing, no base-uri rewrite, no `data:` document.
 */
export const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // React style attributes and the theme variables are inline styles.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // The user-chosen gateway over https, plus a loopback gateway for local models.
  'connect-src https: http://localhost:* http://127.0.0.1:*',
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

/**
 * A meta-tag policy cannot carry `frame-ancestors`, `report-uri` or `sandbox`;
 * those need a header, which GitHub Pages does not allow. Shirobanakan frames
 * nothing and submits no form, so `frame-src 'none'` and `form-action 'none'`
 * cover the app's own surface.
 */
export const CSP_META_HTTP_EQUIV = 'Content-Security-Policy';
