// Reproducible performance baseline of the production build (npm run build, then npm run perf:baseline).
//
// It starts `next start` locally, opens the game in Chromium (mobile and desktop profile, cold cache, local anonymous
// play, no account, no database) and measures per scenario, several runs each:
//   LCP, FCP, CLS (Core Web Vitals), transferred bytes (JS and total), request count, and the longest input delay of
//   20 ball clicks as a stand in for INP (the real INP needs field data of real visitors).
// The result is printed as a Markdown table and written to the file given with --out. With --check the numbers are
// compared with scripts/qa/perf-budget.json and regressions are reported as warnings; the exit code stays 0, so a
// measurement on a noisy machine never blocks a deployment (use --strict to fail on a warning). A run that did not complete (dialog on
// top, ball not clickable, no paint samples, time limit) is reported as skipped and counts as a warning, never as a clean value.
//
// Nothing here sends data anywhere and no real player data is read: the browser starts with an empty profile.
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => { const index = args.indexOf(`--${name}`); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const RUNS = Number(option("runs", 3));
const PORT = Number(option("port", 8811));
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = option("out", "");
// A run that does not finish within this time is reported and skipped instead of hanging the whole measurement.
const RUN_TIMEOUT_MS = Number(option("run-timeout", 90000));
// By default a returning player is measured: tutorial and news dialog done, German interface. --tutorial measures a brand new club.
const WITH_TUTORIAL = flag("tutorial");
// Test hook: the program that starts the local server (default: the Next.js of this checkout). A stub lets the regression
// tests exercise the clean-up without a build.
const NEXT_BIN = option("next-bin", "node_modules/.bin/next");
const SERVER_START_TIMEOUT_MS = Number(option("server-timeout", 120000));
const BALL_CLICKS = 20;
const BUDGET_FILE = new URL("./perf-budget.json", import.meta.url);

/** The id of the newest "Was ist neu" entry. The game opens the window for a returning player until this exact value is stored. */
export function latestWhatsNewId(source = readFileSync(new URL("../../app/whats-new.ts", import.meta.url), "utf8")) {
  const match = /export const WHATS_NEW[^=]*=\s*\[\s*\{\s*id:\s*"([^"]+)"/.exec(source);
  if (!match) throw new Error("Could not read the newest id from app/whats-new.ts");
  return match[1];
}

const PROFILES = {
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, cpuSlowdown: 4, network: { latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 } },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, cpuSlowdown: 1, network: null },
};
// "tab" is the position of the tab in the main navigation (Home, Spiele, Saison, Kader, Karriere, Packs, Club); it does not depend on the language.
const SCENARIOS = [
  { id: "start", path: "/", label: "Erststart (Home)", tab: 0 },
  { id: "kader", path: "/kader", label: "Kader", tab: 3 },
  { id: "packs", path: "/packs", label: "Packshop", tab: 5 },
  { id: "spiele", path: "/spiele", label: "Spiele", tab: 1 },
];

/** Waits until the server answers or has died. A server that exited before answering is reported at once, not after the timeout. */
async function waitForServer(server, timeout) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (server.exitCode !== null || server.signalCode !== null) throw new Error(`The server exited before it answered (code ${server.exitCode ?? server.signalCode})`);
    try { if ((await fetch(BASE)).ok) return; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Server on ${BASE} did not start within ${timeout} ms`);
}

/** Rejects when a step takes longer than the limit, so one stuck page never hangs the whole measurement. */
const withTimeout = (promise, ms, label) => {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: time limit of ${ms} ms exceeded`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};
const log = (message) => console.error(`[perf] ${message}`);

const median = (values) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0; };
const kb = (bytes) => Math.round(bytes / 102.4) / 10;

/** One cold load of one scenario. Throws when anything the measurement relies on did not happen, so an incomplete run is never reported as a clean number. */
async function measureOnce(browser, profile, scenario, track) {
  const newsId = latestWhatsNewId();
  const context = await browser.newContext({ viewport: profile.viewport, deviceScaleFactor: profile.deviceScaleFactor, isMobile: profile.isMobile, hasTouch: profile.hasTouch, serviceWorkers: "block", locale: "de-CH" });
  track.context = context;
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (profile.network) await cdp.send("Network.emulateNetworkConditions", { offline: false, ...profile.network });
  if (profile.cpuSlowdown > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpuSlowdown });
  const types = new Map();
  let total = 0, requests = 0, scriptBytes = 0;
  cdp.on("Network.responseReceived", (event) => { types.set(event.requestId, event.type); });
  cdp.on("Network.loadingFinished", (event) => { const bytes = event.encodedDataLength ?? 0; total += bytes; requests++; if (types.get(event.requestId) === "Script") scriptBytes += bytes; });
  // A returning player is measured: German interface, tutorial done and the real newest "Was ist neu" id stored, so no dialog covers the ball.
  // --tutorial leaves both unset and measures a brand new club instead.
  await page.addInitScript(([withTutorial, seedNewsId]) => {
    try {
      window.localStorage.setItem("goalClickerLocaleV1", "de");
      if (!withTutorial) {
        window.localStorage.setItem("goalClickerTutorialV1", JSON.stringify({ status: "done", done: [], visited: [] }));
        window.localStorage.setItem("goalClickerWhatsNewSeenV1", seedNewsId);
      }
    } catch { /* no storage */ }
  }, [WITH_TUTORIAL, newsId]);
  await page.addInitScript(() => {
    window.__perf = { lcp: 0, cls: 0, fcp: 0, events: [], ballClicks: 0, frames: [] };
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__perf.lcp = entry.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__perf.cls += entry.value; }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (entry.name === "first-contentful-paint") window.__perf.fcp = entry.startTime; }).observe({ type: "paint", buffered: true });
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__perf.events.push(entry.duration); }).observe({ type: "event", durationThreshold: 16, buffered: true });
    // Proof that a click reached the ball and the page painted afterwards: time from the pointer event to the next frame.
    document.addEventListener("pointerdown", (event) => {
      const target = event.target instanceof Element ? event.target.closest("button") : null;
      if (!target || !/anklicken/i.test(target.getAttribute("aria-label") ?? "")) return;
      window.__perf.ballClicks++;
      const start = event.timeStamp;
      requestAnimationFrame(() => requestAnimationFrame(() => window.__perf.frames.push(performance.now() - start)));
    }, true);
  });
  const started = Date.now();
  await page.goto(BASE + scenario.path, { waitUntil: "load" });
  // Ready means the target panel itself is on screen: its tab in the main navigation is the current page, and for Home the ball is
  // visible while for every other panel it is not (the panel replaced Home). Language independent, no dialog on top.
  const tab = page.locator(`nav.section-navigation > button:nth-child(${scenario.tab + 1})`);
  await tab.waitFor({ state: "visible", timeout: 60000 });
  await page.waitForFunction(({ index }) => document.querySelector(`nav.section-navigation > button:nth-child(${index + 1})`)?.getAttribute("aria-current") === "page", { index: scenario.tab }, { timeout: 60000 });
  const ball = page.getByRole("button", { name: /anklicken/i }).first();
  if (scenario.id === "start") await ball.waitFor({ state: "visible", timeout: 60000 });
  else {
    await page.waitForFunction(() => document.querySelector("main")?.innerText.trim().length > 40, undefined, { timeout: 60000 });
    if (await ball.isVisible()) throw new Error(`${scenario.id}: the Home ball is still visible, the panel did not open`);
  }
  const ready = Date.now() - started;
  // The gate that hid the ball in the first version of this script: no dialog may cover the game, tutorial and news state must be what was seeded.
  const gate = await page.evaluate(() => ({
    dialogs: document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length,
    tutorial: window.localStorage.getItem("goalClickerTutorialV1"),
    news: window.localStorage.getItem("goalClickerWhatsNewSeenV1"),
  }));
  if (!WITH_TUTORIAL) {
    if (gate.dialogs > 0) throw new Error(`${scenario.id}: ${gate.dialogs} dialog(s) cover the game`);
    if (JSON.parse(gate.tutorial ?? "{}").status !== "done") throw new Error(`${scenario.id}: the tutorial is not finished (${gate.tutorial})`);
    if (gate.news !== newsId) throw new Error(`${scenario.id}: the stored news id ${gate.news} is not the current ${newsId}`);
  }
  await page.waitForLoadState("networkidle").catch(() => undefined);
  // 20 real clicks on the ball, no forcing past an overlay: if the ball cannot be clicked the run fails instead of passing quietly.
  if (scenario.id === "start") {
    for (let click = 0; click < BALL_CLICKS; click++) { await ball.click({ timeout: 10000 }); await page.waitForTimeout(60); }
  }
  await page.waitForTimeout(500);
  const result = await page.evaluate(() => ({ lcp: window.__perf.lcp, cls: window.__perf.cls, fcp: window.__perf.fcp, worstEvent: Math.max(0, ...window.__perf.events), ballClicks: window.__perf.ballClicks, frames: window.__perf.frames.length, worstFrame: Math.max(0, ...window.__perf.frames) }));
  if (scenario.id === "start" && (result.ballClicks !== BALL_CLICKS || result.frames !== BALL_CLICKS)) throw new Error(`start: ${result.ballClicks} of ${BALL_CLICKS} ball clicks reached the ball and ${result.frames} produced a frame sample`);
  if (!result.fcp || !result.lcp) throw new Error(`${scenario.id}: no paint samples (FCP ${result.fcp}, LCP ${result.lcp})`);
  return { ...result, ready, totalBytes: total, scriptBytes, requests };
}

async function measure(browser, profile, scenario) {
  const track = { context: null };
  try { return await withTimeout(measureOnce(browser, profile, scenario, track), RUN_TIMEOUT_MS, scenario.id); }
  finally { await track.context?.close().catch(() => undefined); }
}

async function main() {
  if (!existsSync(".next/BUILD_ID") && NEXT_BIN === "node_modules/.bin/next") throw new Error("Run npm run build first.");
  const server = spawn(NEXT_BIN, ["start", "-p", String(PORT), "-H", "127.0.0.1"], { stdio: "ignore", detached: true, env: { ...process.env, PORT: String(PORT) } });
  // A launch that fails (no such program, bad browser path, server that never answers) must not leave the local server behind.
  const stopServer = () => { try { process.kill(-server.pid, "SIGTERM"); } catch { try { server.kill("SIGTERM"); } catch { /* already gone */ } } };
  server.on("error", () => undefined);
  const onSignal = (code) => () => { stopServer(); process.exit(code); };
  process.once("SIGINT", onSignal(130));
  process.once("SIGTERM", onSignal(143));
  let browser;
  const rows = [], failed = [], skipped = [];
  try {
    await waitForServer(server, SERVER_START_TIMEOUT_MS);
    log("Server bereit");
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : { args: ["--no-sandbox"] });
    for (const [profileName, profile] of Object.entries(PROFILES)) {
      for (const scenario of SCENARIOS) {
        const runs = [];
        for (let run = 0; run < RUNS; run++) {
          try { runs.push(await measure(browser, profile, scenario)); log(`${profileName} ${scenario.id} Lauf ${run + 1}/${RUNS} ok`); }
          catch (error) { skipped.push(`${profileName} ${scenario.id} Lauf ${run + 1}`); log(`${profileName} ${scenario.id} Lauf ${run + 1}/${RUNS} übersprungen: ${error.message}`); }
        }
        if (!runs.length) { failed.push(`${profileName} ${scenario.id}`); continue; }
        const pick = (key) => median(runs.map((value) => value[key]));
        rows.push({ profile: profileName, scenario: scenario.id, label: scenario.label, runs: runs.length, lcp: Math.round(pick("lcp")), fcp: Math.round(pick("fcp")), cls: Math.round(pick("cls") * 1000) / 1000, ready: Math.round(pick("ready")), worstEvent: Math.round(pick("worstEvent")), totalKB: kb(pick("totalBytes")), scriptKB: kb(pick("scriptBytes")), requests: Math.round(pick("requests")) });
      }
    }
  } finally {
    await browser?.close().catch(() => undefined);
    stopServer();
  }
  const commit = await new Promise((resolve) => { const git = spawn("git", ["rev-parse", "--short", "HEAD"]); let text = ""; git.stdout.on("data", (chunk) => { text += chunk; }); git.on("close", () => resolve(text.trim() || "unbekannt")); });
  const header = `| Profil | Szenario | Läufe | LCP ms | FCP ms | CLS | bereit ms | längste Eingabe ms | JS KB | gesamt KB | Anfragen |\n|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|`;
  const lines = rows.map((row) => `| ${row.profile} | ${row.label} | ${row.runs}/${RUNS} | ${row.lcp} | ${row.fcp} | ${row.cls} | ${row.ready} | ${row.scenario === "start" ? row.worstEvent : "-"} | ${row.scriptKB} | ${row.totalKB} | ${row.requests} |`);
  const text = [`# Performance Baseline`, ``, `Commit ${commit}, Node ${process.version}, Chromium ${browser?.version?.() ?? ""}, bis zu ${RUNS} Läufe je Zeile (Median), kalter Cache, lokaler \`next start\`, ohne Konto und Datenbank.`, `Mobil: 390 x 844, CPU 4 fach gedrosselt, Netz 1,6 Mbit/s und 150 ms Latenz. Desktop: 1280 x 800 ohne Drosselung.`, `Gemessen wird ein Spieler mit beendetem Tutorial und gelesenen Neuigkeiten (deutsche Oberfläche); die Spalte Läufe zeigt, wie viele Läufe vollständig waren.`, `"längste Eingabe" ist die längste Verarbeitung von ${BALL_CLICKS} echten Ballklicks (Ersatz für INP, nur synthetisch).`, ``, header, ...lines, ``].join("\n");
  console.log(text);
  // An incomplete measurement is never a clean one: skipped runs and rows without any value are reported, and --strict fails on them.
  const incomplete = [...skipped.map((item) => `Lauf übersprungen: ${item}`), ...failed.map((item) => `ohne Messwert: ${item}`)];
  if (OUT) writeFileSync(OUT, text + "\n");
  const checking = flag("check") || flag("strict");
  if (!checking) for (const item of incomplete) console.warn(`WARNUNG ${item}`);
  if (checking) {
    const budget = JSON.parse(readFileSync(BUDGET_FILE, "utf8"));
    const warnings = [...incomplete];
    for (const row of rows) {
      const limits = budget[`${row.profile}:${row.scenario}`];
      if (!limits) continue;
      for (const [key, limit] of Object.entries(limits)) if (row[key] > limit) warnings.push(`${row.profile} ${row.label}: ${key} ${row[key]} über dem Budget ${limit}`);
    }
    for (const warning of warnings) console.warn(`WARNUNG ${warning}`);
    if (!warnings.length) console.log("Alle Werte liegen im Budget.");
    if (flag("strict") && warnings.length) process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error) => { console.error(error); process.exit(1); });
