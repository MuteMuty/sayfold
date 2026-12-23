// Checks that a running Sayfold sends its Content-Security-Policy (src/csp.ts) as a header (lab#90): on the
// page, on the speech worker's script (a <meta> policy doesn't reach Web Workers, so this is the one that
// matters), on an unknown address (the 404 page) and on the listen status. The page's meta tag must say the
// same without frame-ancestors, which works only in the header (lab#176). The policy must be exactly this checkout's, so run it from the commit that was deployed.
//
// Usage: node scripts/check-headers.ts <baseUrl>   (npm run check:headers -- <baseUrl>)
//   after a deploy:  npm run check:headers -- https://sayfold.brightloopapps.com
//   a local build:   npx vite preview, or npx wrangler dev (local only), then point it at that address
// Exit:  0 = every response has the policy, 1 = something is missing (each problem printed)
import { pathToFileURL } from "node:url";
import { CSP, CSP_HEADER, META_CSP } from "../src/csp.ts";

export type HeaderResult = { path: string; status: number; problem?: string };
export type HeaderReport = { ok: boolean; results: HeaderResult[] };
type Fetch = (url: string) => Promise<Response>;

/** An address that is neither a file nor /api/listen, so the 404 page answers it. */
const MISSING = "/sayfold-header-check-404";
const STATUS = "/api/listen/status";

/** The speech worker's script, as the page's entry script names it (`new Worker(new URL("/assets/worker-….js", …))`). */
export const workerScript = (entry: string): string | null => entry.match(/\/?assets\/worker-[\w-]+\.js/)?.[0].replace(/^\/?/, "/") ?? null;

const metaPolicy = (html: string) =>
  html.match(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i)?.[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

export async function checkHeaders(base: string, fetchFn: Fetch = (url) => fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000) })): Promise<HeaderReport> {
  const root = base.replace(/\/$/, "");
  const results: HeaderResult[] = [];
  const check = async (path: string, mustBeOk: boolean, extra?: (body: string) => string | undefined) => {
    let res: Response;
    try {
      res = await fetchFn(root + path);
    } catch (e) {
      results.push({ path, status: 0, problem: `no answer: ${(e as Error).message}` });
      return "";
    }
    const body = await res.text();
    const policy = res.headers.get(CSP_HEADER);
    const problem =
      mustBeOk && res.status !== 200 ? `answered ${res.status}, not 200`
      : policy === null ? `no ${CSP_HEADER} header`
      : policy !== CSP ? `the ${CSP_HEADER} header differs from src/csp.ts: ${policy}`
      : extra?.(body);
    results.push({ path, status: res.status, ...(problem && { problem }) });
    return body;
  };

  const page = await check("/", true, (html) => {
    const meta = metaPolicy(html);
    return meta === undefined ? "no Content-Security-Policy meta tag" : meta !== META_CSP ? `the meta tag isn't the header without its header-only directives: ${meta}` : undefined;
  });
  // The page's module scripts, then the speech worker that one of them starts.
  let worker: string | null = null;
  for (const src of page.matchAll(/<script[^>]+type="module"[^>]*src="([^"]+)"/g)) {
    const entry = await fetchFn(new URL(src[1], root + "/").href).then((r) => r.text(), () => "");
    worker = workerScript(entry);
    if (worker) break;
  }
  if (worker) await check(worker, true);
  else results.push({ path: "speech worker", status: 0, problem: "its script was not found in the page's module scripts" });
  await check(MISSING, false);
  await check(STATUS, false);
  return { ok: results.every((r) => !r.problem), results };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const base = process.argv[2];
  if (!base) {
    console.error("usage: node scripts/check-headers.ts <baseUrl>");
    process.exit(2);
  }
  const r = await checkHeaders(base);
  for (const x of r.results) console.log(`${x.problem ? "FAIL" : "ok  "} ${x.status || "---"} ${x.path}${x.problem ? `: ${x.problem}` : ""}`);
  console.log(r.ok ? `PASS: every response from ${base} sends the Content-Security-Policy` : "FAIL");
  process.exitCode = r.ok ? 0 : 1;
}
