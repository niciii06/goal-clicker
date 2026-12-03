// Regression tests of the performance measurement script (scripts/qa/perf-baseline.mjs) that need neither a build nor a real browser:
// the seeded "Was ist neu" id is the real current one, and every failed launch cleans up the local server it started.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { latestWhatsNewId } from "../scripts/qa/perf-baseline.mjs";
import { WHATS_NEW } from "../app/whats-new.ts";

const SCRIPT = "scripts/qa/perf-baseline.mjs";

test("the news id the measurement stores is the current newest entry, so no dialog covers the ball", () => {
  assert.equal(latestWhatsNewId(), WHATS_NEW[0].id);
  assert.equal(latestWhatsNewId('export const WHATS_NEW: readonly WhatsNewEntry[] = [\n  {\n    id: "2030-01-01-x",\n'), "2030-01-01-x");
  assert.throws(() => latestWhatsNewId("export const OTHER = []"), /newest id/);
});

const alive = (pid: number) => { try { process.kill(pid, 0); return !readFileSync(`/proc/${pid}/stat`, "utf8").includes(") Z"); } catch { return false; } };

/** A stand-in for `next start`: answers on the port, records its pid in a file and keeps running until it is killed. */
function stubServer(dir: string, behaviour: "serve" | "exit") {
  const file = join(dir, `stub-${behaviour}.mjs`);
  const pidFile = join(dir, `${behaviour}.pid`);
  const body = behaviour === "serve"
    ? `import { createServer } from "node:http"; import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const port = Number(process.argv[process.argv.indexOf("-p") + 1]);
createServer((_, res) => res.end("ok")).listen(port, "127.0.0.1");`
    : `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.exit(3);`;
  writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(file, 0o755);
  return { file, pidFile };
}

function run(args: string[], env: Record<string, string>) {
  return new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("close", (code) => resolve({ code, output }));
  });
}

test("a browser that cannot be launched fails the run and leaves no local server behind", async () => {
  const dir = mkdtempSync(join(tmpdir(), "perf-stub-"));
  try {
    const { file, pidFile } = stubServer(dir, "serve");
    const { code, output } = await run(["--runs", "1", "--strict", "--next-bin", file, "--port", String(18800 + (process.pid % 100))], { CHROMIUM_PATH: join(dir, "no-such-chromium") });
    assert.equal(code, 1, output);
    assert.match(output, /executable doesn't exist|Failed to launch/, output);
    const pid = Number(readFileSync(pidFile, "utf8"));
    const until = Date.now() + 4000;
    while (alive(pid) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(alive(pid), false, "the local server was stopped after the failed launch");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a server that dies before it answers is reported at once and the run fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "perf-stub-"));
  try {
    const { file } = stubServer(dir, "exit");
    const started = Date.now();
    const { code, output } = await run(["--runs", "1", "--strict", "--next-bin", file, "--server-timeout", "60000", "--port", String(18900 + (process.pid % 100))], {});
    assert.equal(code, 1, output);
    assert.match(output, /server exited before it answered/i, output);
    assert.ok(Date.now() - started < 30000, "no wait for the full server timeout");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the script stays a plain ES module that does not start a measurement when imported", () => {
  const result = spawnSync(process.execPath, ["-e", `import(${JSON.stringify(new URL(`../${SCRIPT}`, import.meta.url).href)}).then((m) => console.log(typeof m.latestWhatsNewId))`], { encoding: "utf8" });
  assert.equal(result.stdout.trim(), "function", result.stderr);
});
