// The Content-Security-Policy (src/csp.ts) in the built site: a <meta> tag in each page, and, for the app's
// build, the _headers file that makes Cloudflare send it, with frame-ancestors, as a header on every file. Build
// only: the dev server's live reload needs more than the policy allows.
import type { Plugin } from "vite";
import { CSP_HEADER, HEADERS_FILE, META_CSP } from "./src/csp.ts";

export const csp = ({ headers }: { headers: boolean }): Plugin => ({
  name: "sayfold-csp",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": CSP_HEADER, content: META_CSP }, injectTo: "head-prepend" }],
  ...(headers && {
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "_headers", source: HEADERS_FILE });
    },
  }),
});
