// The public information pages (Notion AdSense ticket): game introduction, guide, FAQ and about page in German and English.
// They must stay real content: complete in both languages, no placeholder or invented contact data, no dashes inside the text,
// addresses that do not collide with the game tabs, and a sitemap that lists every page with its language alternate.
import assert from "node:assert/strict";
import test from "node:test";
import { INFO_PAGES, INFO_PAGE_KEYS, INFO_PATHS, INFO_UI, otherLang } from "../app/info/info-content.ts";
import type { InfoPage } from "../app/info/info-content.ts";
import sitemap from "../app/sitemap.ts";
import { TAB_PATHS } from "../app/tab-routes.ts";

const LANGS = ["de", "en"] as const;
function texts(page: InfoPage) {
  return [page.title, page.description, page.heading, page.lead,
    ...page.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.list ?? [])]),
    ...(page.faq ?? []).flatMap((f) => [f.question, f.answer])];
}
const all = LANGS.flatMap((lang) => INFO_PAGE_KEYS.flatMap((key) => texts(INFO_PAGES[lang][key]).map((text) => ({ lang, key, text }))));
const words = (page: InfoPage) => texts(page).join(" ").split(/\s+/).length;

test("every page exists in German and English with the same structure", () => {
  for (const key of INFO_PAGE_KEYS) {
    const de = INFO_PAGES.de[key], en = INFO_PAGES.en[key];
    assert.equal(de.sections.length, en.sections.length, `${key}: same number of sections`);
    assert.equal((de.faq ?? []).length, (en.faq ?? []).length, `${key}: same number of questions`);
    de.sections.forEach((section, index) => {
      assert.equal(section.list?.length ?? 0, en.sections[index].list?.length ?? 0, `${key}/${section.id}: same list length`);
      assert.equal(section.paragraphs.length, en.sections[index].paragraphs.length, `${key}/${section.id}: same paragraph count`);
    });
  }
});

test("the pages carry real content: enough text, a title and description of a usable length, a question for every answer", () => {
  for (const lang of LANGS) {
    assert.ok(words(INFO_PAGES[lang].overview) >= 380, `${lang} overview has substance`);
    assert.ok(words(INFO_PAGES[lang].guide) >= 380, `${lang} guide has substance`);
    assert.ok(INFO_PAGES[lang].faq.faq!.length >= 12, `${lang} FAQ answers at least twelve questions`);
    for (const key of INFO_PAGE_KEYS) {
      const page = INFO_PAGES[lang][key];
      assert.ok(page.title.length >= 20 && page.title.length <= 75, `${lang}/${key} title length ${page.title.length}`);
      assert.ok(page.description.length >= 90 && page.description.length <= 180, `${lang}/${key} description length ${page.description.length}`);
      assert.ok(page.heading && page.lead);
    }
  }
  const titles = LANGS.flatMap((lang) => INFO_PAGE_KEYS.map((key) => INFO_PAGES[lang][key].title));
  assert.equal(new Set(titles).size, titles.length, "every page has its own title");
  const descriptions = LANGS.flatMap((lang) => INFO_PAGE_KEYS.map((key) => INFO_PAGES[lang][key].description));
  assert.equal(new Set(descriptions).size, descriptions.length, "every page has its own description");
});

test("the texts use no dashes between words and no placeholder text", () => {
  for (const { lang, key, text } of all) {
    assert.doesNotMatch(text, /[–—]/, `${lang}/${key}: no en or em dash in "${text.slice(0, 50)}"`);
    assert.doesNotMatch(text, /\s-\s/, `${lang}/${key}: no spaced hyphen in "${text.slice(0, 50)}"`);
    assert.doesNotMatch(text, /lorem|todo|tbd|xxx|\bplatzhalter\b|placeholder/i, `${lang}/${key}: no placeholder`);
  }
});

test("no contact details, operator names, addresses or numbers about players and reviews are invented", () => {
  for (const { lang, key, text } of all) {
    assert.doesNotMatch(text, /@[a-z0-9-]+\.[a-z]{2,}/i, `${lang}/${key}: no email address`);
    assert.doesNotMatch(text, /\+\d{2}\s?\d|\b0\d{2}\s\d{3}\s\d{2}\s\d{2}\b/, `${lang}/${key}: no phone number`);
    assert.doesNotMatch(text, /\b\d{4}\s+[A-ZÄÖÜ][a-zäöüé]+\b.*(strasse|gasse|weg)\b/i, `${lang}/${key}: no street address`);
    assert.doesNotMatch(text, /Tausend|Millionen|\d+\s*(Spieler|Nutzer|users|players)\b.*(registriert|registered)|★|Bewertung|\brated\b|5 stars|testimonial/i, `${lang}/${key}: no invented user numbers or reviews`);
  }
});

test("statements about the game match what it does today: unlimited prices and percentages stay out", () => {
  // Prices, drop chances and bonuses change with balance updates; the public pages name none of them.
  for (const { lang, key, text } of all) assert.doesNotMatch(text, /\d+\s?%|\b\d{2,3}['’]\d{3}\b|\bCHF\b|Fr\.\s?\d/, `${lang}/${key}: no balance numbers in "${text.slice(0, 60)}"`);
  // The facts the pages do name: four co-op players, the seventh day pack without goals, guest versus account.
  assert.match(INFO_PAGES.de.faq.faq!.map((f) => f.answer).join(" "), /Bis zu vier Spieler/);
  assert.match(INFO_PAGES.en.faq.faq!.map((f) => f.answer).join(" "), /Up to four players/);
  assert.match(INFO_PAGES.de.guide.sections.map((s) => s.paragraphs.join(" ")).join(" "), /siebten Tag der Serie gibt es ein Spezialkarten-Pack/);
});

test("the addresses are unique, public and do not collide with a game tab or the API", () => {
  const paths = LANGS.flatMap((lang) => INFO_PAGE_KEYS.map((key) => INFO_PATHS[lang][key]));
  assert.equal(new Set(paths).size, paths.length);
  const tabs = new Set<string>(Object.values(TAB_PATHS));
  for (const path of paths) {
    assert.ok(!tabs.has(path), `${path} is not a tab`);
    assert.match(path, /^\/[a-z/]+$/);
    assert.ok(!path.startsWith("/api") && !path.startsWith("/auth"), `${path} is not an API or login path`);
  }
  for (const key of INFO_PAGE_KEYS) { assert.ok(INFO_PATHS.de[key].startsWith("/") && !INFO_PATHS.de[key].startsWith("/en")); assert.ok(INFO_PATHS.en[key] === "/en" || INFO_PATHS.en[key].startsWith("/en/")); }
});

test("the navigation names every page in both languages and the language link points to the other language", () => {
  for (const lang of LANGS) for (const key of INFO_PAGE_KEYS) assert.ok(INFO_UI[lang].nav[key].length >= 3);
  assert.equal(otherLang("de"), "en");
  assert.equal(otherLang("en"), "de");
});

test("the sitemap lists the start page and every information page once, each with both language alternates", () => {
  const entries = sitemap();
  const urls = entries.map((entry) => entry.url);
  assert.equal(urls[0], "https://goalclicker.ch/");
  assert.equal(new Set(urls).size, urls.length);
  assert.equal(entries.length, 1 + 2 * INFO_PAGE_KEYS.length);
  for (const key of INFO_PAGE_KEYS) for (const lang of LANGS) {
    const entry = entries.find((e) => e.url === `https://goalclicker.ch${INFO_PATHS[lang][key]}`);
    assert.ok(entry, `${lang}/${key} is listed`);
    assert.deepEqual(entry.alternates?.languages, { de: `https://goalclicker.ch${INFO_PATHS.de[key]}`, en: `https://goalclicker.ch${INFO_PATHS.en[key]}` });
  }
});
