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
    assert.match(html, /<meta name="description" content="Goal Clicker ist ein kostenloses Fussball-Idle-Spiel mit Sammelkarten, Packs, Ligaaufstieg, Karriere und Koop-Multiplayer\. Spiele direkt im Browser\."\/>/, path);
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
  // The start page first, then the public information pages (German and English); nothing private has an address.
  const locations = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.equal(locations[0], "https://goalclicker.ch/");
  assert.deepEqual(locations.slice(1).sort(), ["/anleitung", "/en", "/en/about", "/en/faq", "/en/guide", "/faq", "/spiel", "/ueber"].map((path) => `https://goalclicker.ch${path}`).sort());
});

// The public information pages (Notion AdSense ticket): readable without a login and without JavaScript, indexable, each with its own
// canonical, language alternates and the right page language.
const INFO_PAGES = [
  ["/spiel", "de", "/en"], ["/anleitung", "de", "/en/guide"], ["/faq", "de", "/en/faq"], ["/ueber", "de", "/en/about"],
  ["/en", "en", "/spiel"], ["/en/guide", "en", "/anleitung"], ["/en/faq", "en", "/faq"], ["/en/about", "en", "/ueber"],
];

for (const [path, lang, other] of INFO_PAGES) {
  test(`information page ${path} is server rendered, indexable and names its canonical and language alternates (${lang})`, async () => {
    const response = await fetch(`${BASE}${path}`, { headers: { accept: "text/html", cookie: "" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
    assert.equal(response.headers.get("x-robots-tag"), null, "no header that blocks indexing");
    const html = await response.text();
    assert.match(html, new RegExp(`<html lang="${lang}"`), "the page language");
    assert.match(html, /<h1[^>]*>[^<]{10,}<\/h1>/, "a visible main heading");
    assert.match(html, new RegExp(`<link rel="canonical" href="https://goalclicker\\.ch${path}"`), "its own canonical address");
    assert.match(html, new RegExp(`<link rel="alternate" hrefLang="${lang === "de" ? "en" : "de"}" href="https://goalclicker\\.ch${other}"`), "the other language as alternate");
    assert.match(html, /<link rel="alternate" hrefLang="x-default" href="https:\/\/goalclicker\.ch\/(spiel|anleitung|faq|ueber)"/);
    assert.doesNotMatch(html, /<meta name="robots" content="[^"]*noindex/i);
    assert.match(html, /<meta name="robots" content="index, follow"/);
    assert.match(html, /<meta name="google-adsense-account" content="ca-pub-8639135654787161"/, "the AdSense verification stays");
    assert.doesNotMatch(html, /adsbygoogle|pagead2\.googlesyndication/, "no advertising script");
    assert.match(html, /<nav[^>]*aria-label="[^"]+"/, "a navigation");
    assert.match(html, /href="\/"[^>]*>(Jetzt spielen|Play now)</, "a clear way into the game");
    assert.doesNotMatch(html, developmentPreviewMeta);
  });
}

test("the start page links to the public information pages, readable in the served HTML", async () => {
  const html = await (await fetch(BASE, { headers: { accept: "text/html" } })).text();
  for (const path of ["/spiel", "/anleitung", "/faq", "/ueber"]) assert.match(html, new RegExp(`<a href="${path}">`), `${path} is linked from the start page`);
});

test("the sitemap lists the information pages and robots.txt keeps them open", async () => {
  const sitemap = await (await fetch(`${BASE}/sitemap.xml`)).text();
  for (const [path] of INFO_PAGES) assert.match(sitemap, new RegExp(`<loc>https://goalclicker\\.ch${path}</loc>`), `${path} in the sitemap`);
  const robots = await (await fetch(`${BASE}/robots.txt`)).text();
  assert.match(robots, /Disallow: \/api\//);
  assert.doesNotMatch(robots, /Disallow: \/(spiel|anleitung|faq|ueber|en)\b/);
});

test("the game page and the tab addresses keep lang de and their canonical start page", async () => {
  const html = await (await fetch(`${BASE}/kader`, { headers: { accept: "text/html" } })).text();
  assert.match(html, /<html lang="de"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/goalclicker\.ch"\/>/);
});
