// Phone tab bar with five sections (app/compact-nav.ts): which entry stands for Saison and Karriere, and that the
// width in code is the width in CSS, so aria-current and the visible bar switch together. Below the bar, Saison and
// Karriere are links in a labelled sub navigation (one aria-current entry), not tabs.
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

test('the phone sub navigation is a labelled list of links with one current entry, not a tab list', async () => {
  const app = await readFile(new URL('../app/game-app.tsx', import.meta.url), 'utf8');
  const start = app.indexOf('{compactSubnav && <nav');
  assert.ok(start > 0, 'sub navigation rendered as <nav>');
  const subnav = app.slice(start, app.indexOf('</nav>}', start));
  assert.match(subnav, /className="compact-subnav nav-compact-only" aria-label=\{compactSubnav\.label\}/);
  assert.match(subnav, /<a href=\{TAB_PATHS\[item\.id\]\}/);
  assert.match(subnav, /aria-current=\{current \? \(featureTab === item\.id \? "page" : "true"\) : undefined\}/);
  assert.doesNotMatch(subnav, /role="tab|aria-selected|tablist/);
  // A plain click stays in the page and passes the tutorial guard; modified clicks open the address as usual.
  assert.match(subnav, /event\.preventDefault\(\); openFeatureTab\(item\.id\)/);
  // The wide screen sub tabs (Packs, Club) are as on main: no phone only entries in them.
  assert.match(app, /const featureTabs: \{id:FeatureTab;label:string\}\[\] = \['packs','album'\]\.includes\(featureTab\) \? .* : \['club','fabrizio','missions','leaderboard','history'\]\.includes\(featureTab\)/);
  assert.match(app, /<div className="feature-tabs" role="tablist" aria-label="Club World">/);
  for (const locale of ['de', 'en']) {
    const messages = await readFile(new URL(`../app/i18n/messages/${locale}.ts`, import.meta.url), 'utf8');
    assert.match(messages, /"nav\.gamesSections": "[^"]+"/, `${locale}: label Spiele und Saison`);
    assert.match(messages, /"nav\.clubSections": "[^"]+"/, `${locale}: label Club und Karriere`);
  }
});
