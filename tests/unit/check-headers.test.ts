// The header check the director runs against the live site after a deploy (scripts/check-headers.ts):
// the page, the speech worker's script, an unknown address and the listen status must each carry the
// policy from src/csp.ts, and the page's meta tag the same without its header-only directives. Here against a stand-in site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHeaders, workerScript } from "../../scripts/check-headers.ts";
import { CSP, META_CSP } from "../../src/csp.ts";

const PAGE = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${META_CSP}">
<script type="module" crossorigin src="/assets/index-C7hGIUI0.js"></script></head></html>`;
const ENTRY = `send(t){this.worker||(this.worker=new Worker(new URL("/assets/worker-CtRcXy0y.js",import.meta.url),{type:"module"}))}`;

/** A stand-in site: every path answers with the policy unless `without` names it. */
function site({ without = [] as string[], policy = CSP, page = PAGE, entry = ENTRY } = {}) {
  const asked: string[] = [];
  const fetchFn = async (url: string) => {
    const { pathname } = new URL(url);
    asked.push(pathname);
    const body = pathname === "/" ? page : pathname.startsWith("/assets/index-") ? entry : pathname.startsWith("/assets/worker-") ? "self.onmessage=()=>{}" : pathname === "/api/listen/status" ? "{}" : "Nothing here.";
    const status = pathname === "/" || pathname.startsWith("/assets/") || pathname === "/api/listen/status" ? 200 : 404;
    const headers: Record<string, string> = without.includes(pathname) ? {} : { "content-security-policy": policy };
    return new Response(body, { status, headers });
  };
  return { fetchFn, asked };
}

test("finds the speech worker's script in the page's entry script", () => {
  assert.equal(workerScript(ENTRY), "/assets/worker-CtRcXy0y.js");
  assert.equal(workerScript("no worker here"), null);
});

test("passes when the page, the speech worker, an unknown address and the listen status all send the policy", async () => {
  const { fetchFn, asked } = site();
  const r = await checkHeaders("https://sayfold.brightloopapps.com/", fetchFn);
  assert.equal(r.ok, true, JSON.stringify(r.results));
  assert.deepEqual(r.results.map((x) => x.path), ["/", "/assets/worker-CtRcXy0y.js", "/sayfold-header-check-404", "/api/listen/status"]);
  assert.ok(asked.includes("/assets/index-C7hGIUI0.js"), "didn't read the entry script to find the worker");
});

test("fails when the speech worker's script comes without the policy", async () => {
  const r = await checkHeaders("https://sayfold.brightloopapps.com", site({ without: ["/assets/worker-CtRcXy0y.js"] }).fetchFn);
  assert.equal(r.ok, false);
  assert.match(r.results.find((x) => x.path.startsWith("/assets/worker-"))!.problem!, /no Content-Security-Policy header/);
});

test("fails when the page comes without the policy, or with a different one", async () => {
  assert.equal((await checkHeaders("https://x.test", site({ without: ["/"] }).fetchFn)).ok, false);
  const other = await checkHeaders("https://x.test", site({ policy: "default-src *" }).fetchFn);
  assert.equal(other.ok, false);
  assert.match(other.results[0].problem!, /differs from src\/csp\.ts/);
});

test("fails when the page's meta tag isn't the header without its header-only directives", async () => {
  // A different policy, and the header's own, whose frame-ancestors a browser ignores in a meta tag with a warning.
  for (const meta of ["default-src 'self'", CSP]) {
    const r = await checkHeaders("https://x.test", site({ page: PAGE.replace(META_CSP, meta) }).fetchFn);
    assert.equal(r.ok, false, meta);
    assert.match(r.results[0].problem!, /meta tag/);
  }
});

test("fails when the header lets other sites frame the page (lab#176)", async () => {
  const r = await checkHeaders("https://x.test", site({ policy: META_CSP }).fetchFn);
  assert.equal(r.ok, false);
  for (const x of r.results) assert.match(x.problem!, /differs from src\/csp\.ts/, x.path);
});

test("fails when the speech worker's script can't be found", async () => {
  const r = await checkHeaders("https://x.test", site({ entry: "nothing" }).fetchFn);
  assert.equal(r.ok, false);
  assert.match(r.results.find((x) => x.path === "speech worker")!.problem!, /not found/);
});

test("the page and the worker script must answer 200; the others may answer anything, with the policy", async () => {
  const { fetchFn } = site();
  const r = await checkHeaders("https://x.test", async (url) => (new URL(url).pathname === "/" ? new Response("", { status: 500, headers: { "content-security-policy": CSP } }) : fetchFn(url)));
  assert.equal(r.ok, false);
  assert.match(r.results[0].problem!, /500/);
});
