// The page's Content-Security-Policy (src/csp.ts): a meta tag in the built pages and a header on every response. The
// visitor's token and text may only ever go to api.github.com; the page may otherwise talk only to
// itself and the lab hub (likes and the shared analytics script, which sends to PostHog's EU host).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { HtmlTagDescriptor, Plugin, UserConfig } from "vite";
import { CSP, HEADERS_FILE, META_CSP, directives, headerOnly } from "../../src/csp.ts";
import { ORIGINS } from "../../src/server/config.ts";
import { listenUrl } from "../../src/core/live.ts";
import { allowedOrigin, handle } from "../../src/server/listen.ts";
import { LISTEN_PATH, STATUS_PATH } from "../../src/listen/protocol.ts";
import { setup } from "./server-fakes.ts";
import appConfig from "../../vite.config.ts";
import notFoundConfig from "../../vite.404.config.ts";

const policy = (csp: string) => new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k!, v]));

test("connect-src allows only Sayfold itself (its live-text WebSocket named too), GitHub's API and the hub's likes and analytics", () => {
  assert.deepEqual(policy(CSP).get("connect-src"), [
    "'self'", "wss://sayfold.brightloopapps.com", "wss://sayfold.erko-erka1.workers.dev",
    "https://api.github.com", "https://lab.brightloopapps.com", "https://eu.i.posthog.com",
  ]);
});

test("the WebSocket addresses are exactly the Worker's own origins, on wss:", () => {
  assert.deepEqual(policy(CSP).get("connect-src")!.filter((v) => v.startsWith("wss:")), ORIGINS.map((o) => o.replace(/^https:/, "wss:")));
});

test("on the launch address and on workers.dev, the page may open its own live-text socket, and the Worker takes it", () => {
  const connect = policy(CSP).get("connect-src")!;
  for (const host of ["sayfold.brightloopapps.com", "sayfold.erko-erka1.workers.dev"]) {
    const url = new URL(listenUrl({ protocol: "https:", host }));
    assert.equal(url.href, `wss://${host}/api/listen`);
    assert.ok(connect.includes(url.origin), `connect-src doesn't name ${url.origin}`);
    assert.ok(allowedOrigin(`https://${host}`), `the Worker refuses the page on ${host}`);
  }
});

test("everything else defaults to Sayfold itself, with nothing to embed and no forms to post", () => {
  const p = policy(CSP);
  assert.deepEqual(p.get("default-src"), ["'self'"]);
  // WebAssembly may compile (the speech runtime), in case a browser hands the page's policy to its worker.
  assert.deepEqual(p.get("script-src"), ["'self'", "'wasm-unsafe-eval'", "https://lab.brightloopapps.com"]);
  assert.deepEqual(p.get("img-src"), ["'self'", "data:"]);
  assert.deepEqual(p.get("object-src"), ["'none'"]);
  assert.deepEqual(p.get("base-uri"), ["'none'"]);
  assert.deepEqual(p.get("form-action"), ["'none'"]);
});

test("no other site may frame Sayfold: only the header says so, as browsers ignore frame-ancestors in a meta tag (lab#176)", () => {
  assert.deepEqual(policy(CSP).get("frame-ancestors"), ["'none'"]);
  assert.equal(policy(META_CSP).has("frame-ancestors"), false);
  const header = policy(CSP);
  for (const name of Object.keys(headerOnly)) assert.ok(header.delete(name), `${name} isn't in the header`);
  assert.deepEqual([...policy(META_CSP)], [...header], "the meta tag isn't the header without its header-only directives");
});

test("no wildcards, no inline scripts or styles, no JavaScript eval", () => {
  for (const [name, values] of Object.entries({ ...directives, ...headerOnly })) {
    for (const v of values) assert.ok(!/\*|unsafe-inline|(?<!wasm-)unsafe-eval|unsafe-hashes/.test(v), `${name} ${v}`);
  }
});

// --- the policy as a response header (lab#90) ------------------------------------------------------------
// A <meta> policy doesn't reach Web Workers, so the speech worker would run with none. The same policy is
// therefore sent as a header on every response, with frame-ancestors, which works only there (lab#176): Cloudflare's _headers file for the page's files, and the
// Worker for what it answers itself. Both come from src/csp.ts, as the meta tag does.

/** Cloudflare's _headers format: a path line, then indented "Name: value" lines, # for comments. */
const parseHeaders = (file: string) => {
  const rules = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const line of file.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) rules.set(line.trim(), (current = new Map()));
    else {
      const i = line.indexOf(":");
      current!.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
    }
  }
  return rules;
};

test("the _headers file sends the policy on every path, and keeps the long cache for built files and the model", () => {
  const rules = parseHeaders(HEADERS_FILE);
  assert.equal(rules.get("/*")?.get("content-security-policy"), CSP);
  assert.equal(rules.get("/assets/*")?.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(rules.get("/models/*")?.get("cache-control"), "public, max-age=31536000, immutable");
  assert.deepEqual([...rules.keys()], ["/*", "/assets/*", "/models/*"]);
  assert.ok(CSP.length < 2000, "Cloudflare takes header values up to 2,000 characters");
});

/** What the built site gets from the Vite plugin: the meta tag in a page, the _headers file it writes. */
const built = async (config: UserConfig) => {
  const plugin = (config.plugins as Plugin[]).find((p) => p.name === "sayfold-csp")!;
  assert.ok(plugin, "no sayfold-csp plugin");
  assert.equal(plugin.apply, "build", "the dev server goes without the policy: its live reload needs more");
  const tags = (plugin.transformIndexHtml as () => HtmlTagDescriptor[])();
  const meta = tags.find((t) => t.tag === "meta" && t.attrs?.["http-equiv"] === "Content-Security-Policy");
  const files: { fileName?: string; source?: string | Uint8Array }[] = [];
  const emit = plugin.generateBundle as ((this: { emitFile(f: object): string }) => void) | undefined;
  emit?.call({ emitFile: (f: { fileName?: string; source?: string }) => (files.push(f), "") });
  return { meta: meta?.attrs?.content, headers: files.find((f) => f.fileName === "_headers")?.source };
};

test("the _headers file, the preview server and the Worker all send the header's policy, and the pages have the meta tag's", async () => {
  const app = await built(appConfig as UserConfig);
  assert.equal(app.meta, META_CSP);
  assert.equal(app.headers, HEADERS_FILE, "the build doesn't write the generated _headers file");
  const header = parseHeaders(String(app.headers)).get("/*")!.get("content-security-policy");
  assert.equal(header, CSP);

  // vite preview ignores _headers, so the playtest's local build gets the header from the preview server.
  assert.equal((appConfig as UserConfig).preview?.headers?.["Content-Security-Policy"], CSP);

  // The 404 page gets the meta tag too, and its own build pass leaves the app's _headers alone.
  const notFound = await built(notFoundConfig as UserConfig);
  assert.equal(notFound.meta, app.meta);
  assert.equal(notFound.headers, undefined);

  // What the Worker answers itself: the listen status, refusals, and anything it hands to the assets.
  const s = setup();
  const answers = [
    await handle(new Request(`https://sayfold.brightloopapps.com${STATUS_PATH}`), s.rt),
    await handle(new Request(`https://sayfold.brightloopapps.com${STATUS_PATH}`, { method: "POST" }), s.rt),
    await handle(new Request(`https://sayfold.brightloopapps.com${LISTEN_PATH}`), s.rt),
    await handle(new Request("https://sayfold.brightloopapps.com/no-such-page"), s.rt),
  ];
  for (const res of answers) assert.equal(res.headers.get("content-security-policy"), CSP, `${res.status}`);
});

test("a response the assets already gave the policy keeps it, once", async () => {
  const s = setup();
  s.rt.assets.fetch = async () => new Response("<!doctype html>", { status: 404, headers: { "content-security-policy": CSP, "content-type": "text/html" } });
  const res = await handle(new Request("https://sayfold.brightloopapps.com/missing"), s.rt);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("content-security-policy"), CSP);
  assert.equal(res.headers.get("content-type"), "text/html");
  assert.equal(await res.text(), "<!doctype html>");
});
