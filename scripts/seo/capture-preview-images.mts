// Captures the preview images of the public page (app/site-preview.ts) from the real game: the Home screen of a
// synthetic guest save, without account, names or added text. Needs a production build served locally:
//   npx next build && npx next start -p 8890
//   PREVIEW_BASE=http://127.0.0.1:8890 PREVIEW_OUT=/tmp/preview npx tsx scripts/seo/capture-preview-images.mts
// It writes square.png (goal counter and ball, for search) and wide.png (the ball arena at 1.91 to 1, for link
// previews) at three times the CSS size. The committed files were scaled with Lanczos to 1200 x 1200 and 1200 x 630
// and saved as progressive JPEG, quality 78, without metadata (public/preview/goal-clicker-arena-square.jpg,
// app/opengraph-image.jpg, app/twitter-image.jpg).
import { chromium } from 'playwright-core';
import { normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import { WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const BASE = process.env.PREVIEW_BASE ?? 'http://127.0.0.1:8890';
const OUT = process.env.PREVIEW_OUT ?? '.';
const SAVE_KEY = 'goalClickerSiteSaveV3';
type Box = { x: number; y: number; width: number; height: number };

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  // A fresh guest save made by the game itself, then a plausible mid game state (no random screen events).
  const first = await browser.newPage();
  await first.goto(BASE, { waitUntil: 'networkidle' });
  await first.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  const base = JSON.parse((await first.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!);
  await first.close();
  const now = Date.now();
  const features = normalizeGameFeatures(structuredClone(base.features));
  features.starXI = setBestStarXI({ ...features.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 97).slice(0, 120).map((p) => p.id) });
  features.nextEventAt = now + 1e9; features.nextVarAt = now + 1e9; features.transferSaga.nextAt = now + 1e9;
  const save = JSON.stringify({ ...base, goals: 2.43e6, totalGoals: 3.9e6, seasonGoals: 2.43e6, clicks: 12345, seasons: 3, stars: 4, features: normalizeGameFeatures(features), lastSaved: now });

  async function capture(width: number, clip: (r: Record<'stage' | 'label' | 'ball', Box>) => Box, file: string) {
    const page = await browser.newPage({ viewport: { width, height: 2200 }, deviceScaleFactor: 3, colorScheme: 'light', locale: 'de-CH' });
    // tsx keeps function names with a __name helper; functions passed to page.evaluate need it in the browser too.
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.evaluate(([key, value, seenKey, seen]) => { localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(seenKey, seen); }, [SAVE_KEY, save, WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id]);
    await page.goto(`${BASE}/home`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(3000);
    const rects = await page.evaluate(() => {
      const box = (selector: string) => { const r = document.querySelector(selector)!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
      return { stage: box('.ball-stage'), label: box('.score-label'), ball: box('.ball-button') };
    });
    await page.screenshot({ path: `${OUT}/${file}`, clip: clip(rects) });
    await page.close();
  }
  // Square: the goal counter above the ball, centred on the ball, down to the bottom of the arena.
  await capture(1280, (r) => { const top = r.label.y - 24; const size = Math.round(r.stage.y + r.stage.height - top + 2); const cx = r.ball.x + r.ball.width / 2; return { x: cx - size / 2, y: top, width: size, height: size }; }, 'square.png');
  // Wide: inside the ball arena at 1.91 to 1, so no page background shows in the corners.
  await capture(1600, (r) => { const width = r.stage.width - 10; const height = width / (1200 / 630); return { x: r.stage.x + 5, y: r.stage.y + r.stage.height / 2 - height / 2, width, height }; }, 'wide.png');
} finally {
  await browser.close();
}
