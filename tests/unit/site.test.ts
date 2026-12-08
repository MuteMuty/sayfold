// Crawlers and unknown addresses: a real robots.txt and sitemap, and the 404 page for an address that is
// neither a file nor /api/listen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("unknown paths get the 404 page", () => {
  assert.match(read("wrangler.jsonc"), /"not_found_handling":\s*"404-page"/);
  const page = read("404.html");
  assert.match(page, /<meta name="robots" content="noindex" \/>/);
  assert.match(page, /class="bl-nav bl-nav--flow"/);
  assert.match(page, /class="bl-footer bl-footer--compact"/);
  assert.match(page, /Nothing here\./);
  assert.match(read("package.json"), /vite build --config vite\.404\.config\.ts/);
});

test("robots.txt points at the sitemap, which lists the app", () => {
  assert.equal(read("public/robots.txt"), "User-agent: *\nAllow: /\nSitemap: https://sayfold.brightloopapps.com/sitemap.xml\n");
  assert.match(read("public/sitemap.xml"), /<loc>https:\/\/sayfold\.brightloopapps\.com\/<\/loc>/);
});

test("the share line is the catalog one-liner, and the footer keeps Source and Privacy apart", () => {
  const page = read("index.html");
  assert.match(page, /<meta property="og:description" content="Say an idea, get it as text, send it to your repo\." \/>/);
  for (const file of ["index.html", "404.html"]) assert.match(read(file), /Source<\/a> · <a href="https:\/\/lab\.brightloopapps\.com\/privacy">Privacy<\/a>/, file);
});
