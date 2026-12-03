// Phone tab bar with five sections (app/compact-nav.ts): which entry stands for Saison and Karriere, and that the
// width in code is the width in CSS, so aria-current and the visible bar switch together.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { COMPACT_NAV_QUERY, compactChildrenOf, compactSectionOf, isCompactNavChild } from '../app/compact-nav.ts';
import { TAB_PATHS } from '../app/tab-routes.ts';

test('Saison belongs to Spiele and Karriere to Club; every other section stands for itself', () => {
  assert.equal(compactSectionOf('season'), 'cup');
  assert.equal(compactSectionOf('career'), 'club');
  for (const section of ['home', 'cup', 'squad', 'packs', 'club']) assert.equal(compactSectionOf(section), section);
  assert.deepEqual(compactChildrenOf('cup'), ['season']);
  assert.deepEqual(compactChildrenOf('club'), ['career']);
  assert.deepEqual(compactChildrenOf('packs'), []);
  assert.equal(isCompactNavChild('season'), true);
  assert.equal(isCompactNavChild('toString'), false, 'no inherited keys');
  // Five sections remain in the phone tab bar; all seven keep their address.
  const main = ['home', 'cup', 'season', 'squad', 'career', 'packs', 'club'];
  assert.deepEqual(main.filter((section) => !isCompactNavChild(section)), ['home', 'cup', 'squad', 'packs', 'club']);
  assert.deepEqual(new Set(main.map(compactSectionOf)), new Set(['home', 'cup', 'squad', 'packs', 'club']));
  assert.equal(TAB_PATHS.season, '/saison');
  assert.equal(TAB_PATHS.career, '/karriere');
});

test('the phone tab bar width in code matches the CSS, and wide screens hide the phone only sub tabs', async () => {
  const css = await readFile(new URL('../app/styles/base.css', import.meta.url), 'utf8');
  assert.equal(COMPACT_NAV_QUERY, '(max-width: 780px)');
  const block = css.slice(css.indexOf('@media (max-width: 780px) {\n  .app-shell { padding-bottom'));
  assert.match(block.slice(0, block.indexOf('\n}\n')), /\.section-navigation \.nav-wide-only \{ display: none; \}/);
  assert.match(css, /@media not all and \(max-width: 780px\) \{ \.nav-compact-only \{ display: none !important; \} \}/);
  const app = await readFile(new URL('../app/game-app.tsx', import.meta.url), 'utf8');
  // aria-current follows the visible bar; the visible state itself comes from CSS (no flash before hydration).
  assert.match(app, /aria-current=\{currentSection===tab\.id\?'page':undefined\}/);
  assert.match(app, /isCompactNavChild\(tab\.id\)\?' nav-wide-only':''/);
});
