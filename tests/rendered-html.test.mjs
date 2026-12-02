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
  assert.deepEqual([...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]), ["https://goalclicker.ch/"]);
});

test("the page shows the bouncing ball of the start screen while the game code loads, not a bare card", async () => {
  const html = await (await fetch(BASE, { headers: { accept: "text/html" } })).text();
  assert.match(html, /class="account-boot-ball"/);
  assert.match(html, /Spiel wird geladen/);
});
