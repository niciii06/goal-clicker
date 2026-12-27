// Production build check: `next start` serves the game page and the API with the expected headers.
// Run after `npm run build` (npm test does both).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";

const PORT = Number(process.env.RENDER_TEST_PORT ?? 3917);
const BASE = `http://127.0.0.1:${PORT}`;
let server;

before(async () => {
  assert.ok(existsSync(".next/BUILD_ID"), "Run npm run build first.");
  // Without Supabase keys the server runs in anonymous mode, exactly like local development.
  const env = { ...process.env, PORT: String(PORT) };
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "VERCEL", "AUTH_REQUIRED"]) delete env[key];
  server = spawn("node_modules/.bin/next", ["start", "-p", String(PORT), "-H", "127.0.0.1"], { stdio: "ignore", detached: true, env });
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    try { if ((await fetch(BASE)).ok) return; } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("next start did not answer");
});

after(() => {
  if (server?.pid) { try { process.kill(-server.pid, "SIGTERM"); } catch { server.kill("SIGTERM"); } }
});

const developmentPreviewMeta = /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("renders the production page with security headers and without preview metadata", async () => {
  const response = await fetch(BASE, { headers: { accept: "text/html" } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-powered-by"), null);
  const html = await response.text();
  assert.doesNotMatch(html, developmentPreviewMeta);
  assert.match(html, /Goal Clicker/);
});

test("the account API reports that login is not configured on a server without keys", async () => {
  const response = await fetch(`${BASE}/api/account`);
  assert.equal(response.status, 200);
  // A developer machine without login settings plays anonymously; a host would say "misconfigured".
  assert.deepEqual(await response.json(), { configured: false, mode: "anonymous", signedIn: false });
});

test("the app manifest, its icons, the service worker and the offline page are served", async () => {
  const html = await (await fetch(BASE)).text();
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/);
  const response = await fetch(`${BASE}/manifest.webmanifest`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /manifest\+json/);
  const manifest = await response.json();
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/home");
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));
  for (const path of [...manifest.icons.map((icon) => icon.src), "/sw.js", "/offline.html"]) {
    assert.equal((await fetch(`${BASE}${path}`)).status, 200, path);
  }
  assert.match((await fetch(`${BASE}/sw.js`)).headers.get("content-type") ?? "", /javascript/);
});

// Notion SEO ticket: what a crawler gets without login. The start page and a tab address name the one canonical
// address and allow indexing; robots.txt and the sitemap are served; nothing says noindex.
test("the start page and a tab address name the canonical address and allow indexing", async () => {
  for (const path of ["/", "/kader"]) {
    const response = await fetch(`${BASE}${path}`, { headers: { accept: "text/html" } });
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("x-robots-tag"), null, path);
    const html = await response.text();
    const canonicals = html.match(/<link rel="canonical"[^>]*>/g) ?? [];
    assert.deepEqual(canonicals, ['<link rel="canonical" href="https://goalclicker.ch"/>'], path);
    assert.match(html, /<meta name="robots" content="index, follow"\/>/, path);
    assert.doesNotMatch(html, /noindex|nofollow/i, path);
    assert.match(html, /<title>Goal Clicker \| Football Idle Club<\/title>/, path);
    assert.match(html, /<meta name="description" content="Vom Schweizer Quartier bis in die Weltliga: Baue deinen Verein auf und spiele kostenlos im Browser, solo oder im Koop\."\/>/, path);
  }
});

// Notion SEO ticket, preview image: one og:image and one twitter:image (the wide game screenshot), one JSON-LD
// WebPage with the square screenshot as primaryImageOfPage, all on absolute canonical URLs, all served as JPEG with the
// stated size. The game page itself never requests them.
const jpegSize = (bytes) => {
  assert.equal(bytes[0], 0xff); assert.equal(bytes[1], 0xd8);
  for (let i = 2; i < bytes.length;) {
    const marker = bytes[i + 1], length = (bytes[i + 2] << 8) + bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xc2) return { height: (bytes[i + 5] << 8) + bytes[i + 6], width: (bytes[i + 7] << 8) + bytes[i + 8] };
    i += 2 + length;
  }
  throw new Error("no JPEG frame header");
};
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => JSON.parse(m[1]));
const metaContent = (html, key) => [...html.matchAll(new RegExp(`<meta (?:property|name)="${key.replace(/[.:]/g, "\\$&")}" content="([^"]*)"\\/>`, "g"))].map((m) => m[1]);

test("the preview images: one wide image for link previews, one square image for search, coherent and served", async () => {
  for (const path of ["/", "/kader"]) {
    const html = await (await fetch(`${BASE}${path}`)).text();
    const description = "Vom Schweizer Quartier bis in die Weltliga: Baue deinen Verein auf und spiele kostenlos im Browser, solo oder im Koop.";
    assert.deepEqual(metaContent(html, "og:description"), [description], path);
    assert.deepEqual(metaContent(html, "twitter:description"), [description], path);
    assert.deepEqual(metaContent(html, "og:url"), ["https://goalclicker.ch"], path);
    assert.deepEqual(metaContent(html, "twitter:card"), ["summary_large_image"], path);
    const wide = { alt: "Spielszene aus Goal Clicker: der Fussball zum Anklicken in der Goal Clicker Arena", width: 1200, height: 630 };
    for (const prefix of ["og:image", "twitter:image"]) {
      const urls = metaContent(html, prefix);
      assert.equal(urls.length, 1, `${path}: one ${prefix}`);
      assert.match(urls[0], prefix === "og:image" ? /^https:\/\/goalclicker\.ch\/opengraph-image\.jpg\?/ : /^https:\/\/goalclicker\.ch\/twitter-image\.jpg\?/, path);
      assert.deepEqual(metaContent(html, `${prefix}:alt`), [wide.alt], path);
      assert.deepEqual(metaContent(html, `${prefix}:type`), ["image/jpeg"], path);
      assert.deepEqual(metaContent(html, `${prefix}:width`), [String(wide.width)], path);
      assert.deepEqual(metaContent(html, `${prefix}:height`), [String(wide.height)], path);
      const local = new URL(urls[0]); const response = await fetch(`${BASE}${local.pathname}${local.search}`);
      assert.equal(response.status, 200, urls[0]);
      assert.equal(response.headers.get("content-type"), "image/jpeg", urls[0]);
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert.ok(bytes.length < 60 * 1024, `${urls[0]}: ${bytes.length} bytes`);
      assert.deepEqual(jpegSize(bytes), { width: wide.width, height: wide.height });
    }
    const pages = jsonLd(html).filter((node) => node["@type"] === "WebPage");
    assert.equal(pages.length, 1, `${path}: one WebPage block`);
    const [page] = pages;
    assert.equal(page.url, "https://goalclicker.ch", "the same address as the canonical link");
    assert.equal(page.description, description);
    assert.equal(page.inLanguage, "de-CH");
    assert.equal(page.primaryImageOfPage.url, "https://goalclicker.ch/preview/goal-clicker-arena-square.jpg");
    const square = await fetch(`${BASE}/preview/goal-clicker-arena-square.jpg`);
    assert.equal(square.status, 200);
    assert.equal(square.headers.get("content-type"), "image/jpeg");
    const bytes = new Uint8Array(await square.arrayBuffer());
    assert.ok(bytes.length < 80 * 1024, `square: ${bytes.length} bytes`);
    assert.deepEqual(jpegSize(bytes), { width: 1200, height: 1200 });
    // Only metadata names the images: no img, preload or prefetch in the page.
    assert.doesNotMatch(html, /<(?:img|link)[^>]*(?:opengraph-image|twitter-image|goal-clicker-arena)/, path);
  }
});

// Google Search Central, site names: the start page (also when www.goalclicker.ch serves it) carries one WebSite node
// with the same name as og:site_name and the canonical start address; the tab addresses carry none, even when the
// browser sends the proxy's marker header itself. A hint for search engines, no guarantee.
test("the site name: one WebSite node on the start page only", async () => {
  const site = { "@context": "https://schema.org", "@type": "WebSite", name: "Goal Clicker", url: "https://goalclicker.ch/" };
  for (const [path, init] of [["/", {}], ["/", { headers: { host: "www.goalclicker.ch" } }], ["/?utm_source=test", {}]]) {
    const html = await (await fetch(`${BASE}${path}`, init)).text();
    const nodes = jsonLd(html);
    assert.deepEqual(nodes.filter((node) => node["@type"] === "WebSite"), [site], path);
    assert.deepEqual(nodes.map((node) => node["@type"]), ["WebPage", "WebSite"], path);
    assert.deepEqual(metaContent(html, "og:site_name"), [site.name], path);
    assert.equal((html.match(/<link rel="canonical"[^>]*>/g) ?? []).length, 1, path);
    assert.ok(!nodes.some((node) => "alternateName" in node), path);
  }
  for (const path of ["/home", "/kader", "/spiele", "/club/rangliste"]) {
    for (const headers of [{}, { "x-goal-clicker-home": "1" }]) {
      const response = await fetch(`${BASE}${path}`, { headers });
      assert.equal(response.status, 200, path);
      const nodes = jsonLd(await response.text());
      assert.deepEqual(nodes.map((node) => node["@type"]), ["WebPage"], path);
    }
  }
});

test("robots.txt and the sitemap are served for the canonical address", async () => {
  const robots = await fetch(`${BASE}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get("content-type") ?? "", /^text\/plain\b/);
  const rules = (await robots.text()).trim().split("\n").map((line) => line.trim());
  assert.deepEqual(rules.filter(Boolean), ["User-Agent: *", "Allow: /", "Disallow: /api/", "Disallow: /auth/", "Sitemap: https://goalclicker.ch/sitemap.xml"]);
  const sitemap = await fetch(`${BASE}/sitemap.xml`);
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get("content-type") ?? "", /xml/);
  const xml = await sitemap.text();
  assert.deepEqual([...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]), ["https://goalclicker.ch/"]);
});

test("the page shows the bouncing ball of the start screen while the game code loads, not a bare card", async () => {
  const html = await (await fetch(BASE, { headers: { accept: "text/html" } })).text();
  assert.match(html, /class="account-boot-ball"/);
  assert.match(html, /Spiel wird geladen/);
  // The polite status must not sit inside an aria-busy parent: assistive technology may defer a busy subtree, so the slow hint could stay silent.
  const start = html.indexOf('class="account-screen account-boot"');
  assert.ok(start >= 0, "the start screen is in the page");
  const boot = html.slice(start, html.indexOf("</main>", start));
  assert.match(boot, /role="status"/);
  assert.doesNotMatch(html.slice(Math.max(0, start - 200), start + boot.length), /aria-busy/);
});
