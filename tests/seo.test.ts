// Notion SEO ticket, technical part: one canonical public address, robots.txt and a sitemap with the public start
// page only. Title, description and every visible text stay as they are until the product decision.
import assert from 'node:assert/strict';
import test from 'node:test';
import robots from '../app/robots.ts';
import sitemap from '../app/sitemap.ts';
import { SITE_URL } from '../app/site-url.ts';
import { PREVIEW_SQUARE, SITE_DESCRIPTION, sitePageJsonLd, sitePageJsonLdText } from '../app/site-preview.ts';

test('the public address is the bare domain over https', () => {
  assert.equal(SITE_URL, 'https://goalclicker.ch');
});

test('robots.txt lets every crawler read the public page and keeps the API and the login callback out', () => {
  const result = robots();
  assert.deepEqual(result.rules, [{ userAgent: '*', allow: '/', disallow: ['/api/', '/auth/'] }]);
  assert.equal(result.sitemap, 'https://goalclicker.ch/sitemap.xml');
  assert.equal(result.host, undefined);
});

test('the sitemap lists only the public start page on the canonical address', () => {
  assert.deepEqual(sitemap(), [{ url: 'https://goalclicker.ch/' }]);
});

// The metadata itself (canonical, index, follow, unchanged title and description) is checked in the served HTML
// by tests/rendered-html.test.mjs, since app/layout.tsx imports the style sheets.

test('the search preview: the page names its square game screenshot on the canonical address', () => {
  const page = sitePageJsonLd();
  assert.equal(page['@type'], 'WebPage');
  assert.equal(page.url, SITE_URL);
  assert.equal(page.description, SITE_DESCRIPTION);
  assert.equal(page.primaryImageOfPage.url, 'https://goalclicker.ch/preview/goal-clicker-arena-square.jpg');
  assert.equal(page.primaryImageOfPage.contentUrl, page.primaryImageOfPage.url);
  assert.equal(PREVIEW_SQUARE.width, PREVIEW_SQUARE.height);
  // The hook of the ticket, word for word, and short enough for a search snippet.
  assert.equal(SITE_DESCRIPTION, 'Vom Schweizer Quartier bis in die Weltliga: Baue deinen Verein auf und spiele kostenlos im Browser, solo oder im Koop.');
  assert.ok(SITE_DESCRIPTION.length <= 160);
  assert.ok(!sitePageJsonLdText().includes('<'), 'nothing in the JSON-LD can close the script element');
  assert.deepEqual(JSON.parse(sitePageJsonLdText()), page);
});
