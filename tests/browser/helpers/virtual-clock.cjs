/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload (node --require) for the isolated test server */
// Test only: loaded with NODE_OPTIONS=--require into the isolated test server (never into a production process). Date.now() follows a control file
// (VIRTUAL_CLOCK_FILE: {"virtualAt":ms,"realAt":ms,"rate":number}); without the file or the variable the real clock runs. rate 0 freezes the time,
// so the test moves the match clock by explicit steps and a kickoff time (which seeds the match) is reproducible.
const fs = require('node:fs');
const file = process.env.VIRTUAL_CLOCK_FILE;
if (file) {
  const realNow = Date.now.bind(Date);
  let cached = null, readAt = 0;
  const control = () => {
    const t = realNow();
    if (t - readAt > 15) { readAt = t; try { cached = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { cached = null; } }
    return cached;
  };
  Date.now = () => { const c = control(), t = realNow(); return c ? Math.round(c.virtualAt + (t - c.realAt) * c.rate) : t; };
}
