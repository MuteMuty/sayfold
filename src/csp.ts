// Sayfold's Content-Security-Policy, the one source for all of its copies (lab#90):
//   - a <meta> tag in the built pages (vite.csp.ts; the dev server goes without, as its live reload needs more);
//   - a header on every response, because a <meta> policy doesn't reach Web Workers, and the speech worker
//     would otherwise run with none: Cloudflare's _headers file (HEADERS_FILE, written into dist/ by
//     vite.csp.ts) for the page's files, the Worker (src/server/listen.ts) for what it answers itself, and
//     vite preview's own headers for the playtest's local build (vite preview ignores _headers).
// Requests may go only to Sayfold itself, to GitHub's
// API (where the visitor's own token sends their idea), and to the lab hub: its like counter and the
// shared analytics script, which sends to PostHog's EU host. Nothing else can be fetched, beaconed or
// loaded as an image, so the token and the text have nowhere else to go.
//
// Sayfold's live-text WebSocket (lab#109) is on its own origin, which 'self' covers, but Safari hasn't
// always matched 'self' to wss:, so its addresses are named too: the Worker's own origins, on wss:.
import { ORIGINS } from "./server/config.ts";

export const directives = {
  "default-src": ["'self'"],
  // WebAssembly may compile: the speech runtime is WebAssembly, and some browsers give a worker the page's policy.
  "script-src": ["'self'", "'wasm-unsafe-eval'", "https://lab.brightloopapps.com"],
  "connect-src": ["'self'", ...ORIGINS.map((o) => o.replace(/^https:/, "wss:")), "https://api.github.com", "https://lab.brightloopapps.com", "https://eu.i.posthog.com"],
  "img-src": ["'self'", "data:"],
  "object-src": ["'none'"],
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
} as const satisfies Record<string, readonly string[]>;

export const CSP = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");

/** The policy's response header. */
export const CSP_HEADER = "Content-Security-Policy";

/**
 * Cloudflare's _headers file for dist/ (it replaces public/_headers). Every matching rule applies, so every file
 * gets the policy, and the built files and the model, which carry their version in their path, are kept for good.
 */
export const HEADERS_FILE = `# Generated from src/csp.ts by vite.csp.ts: edit the policy there.
/*
  ${CSP_HEADER}: ${CSP}
# Built files and the model carry their version in their path, so browsers may keep them for good.
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/models/*
  Cache-Control: public, max-age=31536000, immutable
`;
