// Club device settings with enlarged text: heading, language choice, toggles and the news button stay inside their own card, readable and operable.
//   npm run build && node --import tsx --test --test-concurrency=1 tests/browser/device-settings-large-text.test.ts
// Text enlargement is simulated in Chromium (the --text tokens and every px font size in the style sheets grow by the factor); it is not iOS Dynamic
// Type and not Safari. Only the device settings card is asserted. Page level overflow from other sources (mode switch, trophy heading) is logged as
// NOTE, never asserted and never hidden here. Synthetic guest state only; the notification toggle is read but never operated (no permission prompt).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Locator, Page } from 'playwright-core';
import { WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.DEVICE_SETTINGS_PORT ?? 8817), BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
let server: ChildProcess | undefined, browser: Browser;

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } }
});

const TOKENS: Record<string, number> = { caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 };
async function enlargeText(page: Page, factor: number) {
  await page.addStyleTag({ content: `html:root{${Object.entries(TOKENS).map(([name, size]) => `--text-${name}:${size * factor}px !important;`).join('')}}` });
  await page.evaluate((f) => {
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        const styled = rule as CSSStyleRule & { cssRules?: CSSRuleList };
        if (styled.style && /^[\d.]+px$/.test(styled.style.fontSize)) styled.style.fontSize = `${parseFloat(styled.style.fontSize) * f}px`;
        if (styled.cssRules) walk(styled.cssRules);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch { /* cross origin */ } }
  }, factor);
}

// Real touch through the DevTools protocol at the element's centre, mapped through the page scale. Playwright's own tap uses unscaled CSS pixels,
// which misses by the scale when other sources make the page wider than the screen (the emulated browser then shrinks the page to fit).
async function tapAtPageScale(page: Page, target: Locator) {
  const spot = await target.evaluate((el) => { const r = el.getBoundingClientRect(), vv = window.visualViewport!; return { x: (r.left + r.width / 2 - vv.offsetLeft) * vv.scale, y: (r.top + r.height / 2 - vv.offsetTop) * vv.scale }; });
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
}

// An ordinary click or tap: scroll the target to the middle like a person (the fixed bottom navigation can cover the edge), then click, tap, or, when other
// sources shrink the emulated page, tap through the page scale.
async function press(page: Page, target: Locator, touch: boolean) {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  if (!touch) await target.click();
  else if ((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) === 0) await target.tap();
  else await tapAtPageScale(page, target);
}

type Measured = { fits: string[]; pickerFits: boolean; pickerRows: number; labels: string[]; pickerFont: number; toggleFont: number; headingFont: number; smallest: number; pageOverflow: number; checks: boolean[]; pickerLabel: string; newsHeight: number };
function measure(): Measured {
  const card = document.querySelector('.device-settings') as HTMLElement;
  const cs = getComputedStyle(card), cr = card.getBoundingClientRect();
  const inner = { left: cr.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), right: cr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) };
  const fits: string[] = [];
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : ''} "${(el.textContent || '').trim().slice(0, 24)}"`;
  if (card.scrollWidth > card.clientWidth + 1) fits.push(`card scrolls: scrollWidth ${card.scrollWidth} > ${card.clientWidth}`);
  for (const el of Array.from(card.querySelectorAll('*')) as HTMLElement[]) {
    const r = el.getBoundingClientRect(); if (r.width === 0 && r.height === 0) continue;
    if (r.left < inner.left - 0.5 || r.right > inner.right + 0.5) fits.push(`${name(el)} outside the card: ${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(inner.left)}..${Math.round(inner.right)}`);
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') fits.push(`${name(el)} clipped: scrollWidth ${el.scrollWidth} > ${el.clientWidth}`);
  }
  const blocks = Array.from(card.children) as HTMLElement[], rects = blocks.map((b) => b.getBoundingClientRect());
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    if (Math.min(rects[i].right, rects[j].right) - Math.max(rects[i].left, rects[j].left) > 1 && Math.min(rects[i].bottom, rects[j].bottom) - Math.max(rects[i].top, rects[j].top) > 1) fits.push(`blocks ${i + 1} and ${j + 1} overlap`);
  }
  const picker = card.querySelector('.language-picker') as HTMLElement, group = picker.querySelector('[role=radiogroup]') as HTMLElement, buttons = Array.from(group.querySelectorAll('button')) as HTMLElement[];
  const pickerRows = new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size;
  // A/B oracle: the original single non wrapping segmented control; if it fits the card, the refined one must stay one row.
  const saved = [group, ...buttons].map((el) => el.getAttribute('style'));
  group.style.cssText += ';flex-wrap:nowrap;max-width:none'; buttons.forEach((b) => { b.style.cssText += ';white-space:nowrap;overflow-wrap:normal;min-width:auto'; });
  const pickerFits = group.getBoundingClientRect().right <= inner.right + 0.5 && buttons.every((b) => b.scrollWidth <= b.clientWidth + 1);
  [group, ...buttons].forEach((el, i) => { if (saved[i] === null) el.removeAttribute('style'); else el.setAttribute('style', saved[i]!); });
  const news = card.querySelector(':scope > button') as HTMLElement;
  const fonts = Array.from(card.querySelectorAll('p, strong, small, span, button')).map((e) => parseFloat(getComputedStyle(e).fontSize));
  return {
    fits, pickerFits, pickerRows, labels: buttons.map((b) => (b.textContent || '').trim()), pickerFont: parseFloat(getComputedStyle(buttons[0]).fontSize),
    toggleFont: parseFloat(getComputedStyle(card.querySelector('.device-toggle small')!).fontSize), headingFont: parseFloat(getComputedStyle(card.querySelector(':scope > div strong')!).fontSize),
    smallest: Math.min(...fonts), pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    checks: Array.from(card.querySelectorAll('input[type=checkbox]')).map((i) => (i as HTMLInputElement).checked), pickerLabel: (picker.querySelector('span')!.textContent || '').trim(), newsHeight: Math.round(news.getBoundingClientRect().height),
  };
}

const VIEWPORTS = [{ name: 'phone 320', width: 320, height: 568, touch: true }, { name: 'phone 390', width: 390, height: 844, touch: true }, { name: 'desktop 1280', width: 1280, height: 800, touch: false }];
const SCALES = [1, 1.5, 2];
for (const viewport of VIEWPORTS) for (const scheme of ['light', 'dark'] as const) {
  test(`club device settings, ${viewport.name}, ${scheme}: fit their card at 100, 150 and 200 % text`, async () => {
    const baseFont: Record<string, number> = {};
    for (const factor of SCALES) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, colorScheme: scheme, locale: 'de-CH', ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
      try {
        await page.addInitScript('globalThis.__name = (fn) => fn;');
        const problems: string[] = []; page.on('pageerror', (error) => problems.push(error.message));
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
        await page.evaluate(([seenKey, tutorialKey, seenId]) => { localStorage.setItem(seenKey, seenId); localStorage.setItem(tutorialKey, JSON.stringify({ status: 'done' })); }, [WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW[0].id]);
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        const label = `${viewport.name} ${scheme} x${factor}`;
        await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
        await page.locator('.device-settings').waitFor();
        if (factor !== 1) await enlargeText(page, factor);
        await page.waitForTimeout(300);
        const first = await page.evaluate(measure);

        if (process.env.DEVICE_SETTINGS_TABLE) { console.log(`ROW ${label} | ${first.fits.length ? first.fits.slice(0, 3).join('; ') : 'fits'} | original picker row fits ${first.pickerFits}, rows ${first.pickerRows} | overflow ${first.pageOverflow}px`); continue; }

        assert.deepEqual(first.fits, [], `${label}: settings card contents stay inside it`);
        if (factor === 1) { baseFont.picker = first.pickerFont; baseFont.toggle = first.toggleFont; baseFont.heading = first.headingFont; }
        // The simulation scales px sizes only: the language options grow with the factor, inherited sizes (toggle hint, card title) at least never shrink.
        else { assert.ok(first.pickerFont >= baseFont.picker * factor - 0.5 && first.toggleFont >= baseFont.toggle - 0.5 && first.headingFont >= baseFont.heading - 0.5, `${label}: text is not reduced (picker ${first.pickerFont}/${baseFont.picker}, toggle ${first.toggleFont}/${baseFont.toggle}, heading ${first.headingFont}/${baseFont.heading})`); }
        assert.ok(first.smallest >= 11 - 0.5, `${label}: smallest text ${first.smallest}px`);
        if (first.pickerFits) assert.equal(first.pickerRows, 1, `${label}: the original language row fits, so it stays one row`);
        if (factor === 1) assert.ok(first.pickerFits && first.pickerRows === 1, `${label}: normal text keeps the language choice on one row`);
        if (viewport.touch) assert.ok(first.newsHeight >= 44, `${label}: news button ${first.newsHeight}px high`);
        const initialChecks = first.checks, initialLabel = first.pickerLabel;

        // Keyboard: sequential focus starts at the card heading, the first Tab lands on the first language option; every option shows a visible ring.
        const radios = page.locator('.device-settings .language-picker [role=radio]');
        const count = await radios.count(); assert.ok(count >= 2, `${label}: language options present`);
        await press(page, page.locator('.device-settings > div:first-child strong'), viewport.touch);
        const seen: string[] = [];
        for (let i = 0; i < 12 && seen.length < count; i++) {
          await page.keyboard.press('Tab');
          const info = await page.evaluate(() => { const e = document.activeElement as HTMLElement; if (!e || !e.closest('.language-picker')) return null; const s = getComputedStyle(e), r = e.getBoundingClientRect(), vw = document.documentElement.clientWidth, o = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth); return { text: (e.textContent || '').trim(), ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, inside: r.left - o >= -0.5 && r.right + o <= vw + 0.5 }; });
          if (!info) continue;
          assert.ok(info.ring, `${label}: ${info.text} shows a visible keyboard focus ring`); assert.ok(info.inside, `${label}: ${info.text} focus ring lies inside the page`);
          seen.push(info.text);
        }
        assert.deepEqual(seen, first.labels, `${label}: keyboard reaches every language option in order`);

        // Language switching by ordinary click or tap: every language fits too, the checked option follows, the toggles keep their state.
        for (const index of [1, 2, 3, 0].filter((i) => i < count)) {
          await press(page, radios.nth(index), viewport.touch);
          assert.equal(await radios.nth(index).getAttribute('aria-checked'), 'true', `${label}: option ${index + 1} is checked after ordinary operation`);
          const m = await page.evaluate(measure);
          assert.deepEqual(m.fits, [], `${label}: settings stay inside the card in language ${first.labels[index]}`);
          assert.deepEqual(m.checks, initialChecks, `${label}: toggle states unchanged by the language switch`);
          if (m.pickerFits) assert.equal(m.pickerRows, 1, `${label}: ${first.labels[index]}: original row fits, stays one row`);
        }
        assert.equal((await page.evaluate(measure)).pickerLabel, initialLabel, `${label}: back to the first language`);

        // Toggle states: operate the sound toggle (not notifications) with an ordinary click; it flips and flips back, others keep their state.
        const sound = page.locator('.device-settings input[type=checkbox]').first();
        await sound.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        const wasChecked = await sound.isChecked();
        const soundRow = page.locator('.device-settings .device-toggle').first();
        await press(page, soundRow, viewport.touch);
        assert.equal(await sound.isChecked(), !wasChecked, `${label}: sound toggle flips`);
        await press(page, soundRow, viewport.touch);
        assert.deepEqual((await page.evaluate(measure)).checks, initialChecks, `${label}: toggle states restored`);
        assert.deepEqual(problems, []);
        // Not asserted, only reported: other sources can still overflow the page.
        if (first.pageOverflow > 0) console.log(`NOTE ${label}: page overflow ${first.pageOverflow}px from other sources (settings card fits: ${first.fits.length === 0})`);
      } finally { await page.close(); }
    }
  });
}
