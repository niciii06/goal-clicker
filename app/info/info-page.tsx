import type { Metadata } from "next";
import Link from "next/link";
import { SITE_URL } from "../site-url";
import { INFO_PAGES, INFO_PAGE_KEYS, INFO_PATHS, INFO_UI, otherLang } from "./info-content";
import type { InfoLang, InfoPageKey } from "./info-content";
import { LangSync } from "./lang-sync";
import styles from "./info.module.css";

/** Title, description, canonical and the language alternates of one information page. */
export function infoMetadata(lang: InfoLang, key: InfoPageKey): Metadata {
  const page = INFO_PAGES[lang][key];
  const path = INFO_PATHS[lang][key];
  return {
    title: { absolute: page.title },
    description: page.description,
    alternates: {
      canonical: path,
      languages: { de: INFO_PATHS.de[key], en: INFO_PATHS.en[key], "x-default": INFO_PATHS.de[key] },
    },
    openGraph: {
      title: page.title,
      description: page.description,
      url: path,
      siteName: "Goal Clicker",
      locale: lang === "de" ? "de_CH" : "en_GB",
      type: "website",
    },
    twitter: { card: "summary_large_image", title: page.title, description: page.description },
  };
}

/** Structured data of the overview page: only facts the page itself says (free, browser game, two languages). */
function overviewJsonLd(lang: InfoLang) {
  const page = INFO_PAGES[lang].overview;
  return {
    "@context": "https://schema.org",
    "@type": "VideoGame",
    name: "Goal Clicker",
    url: `${SITE_URL}${INFO_PATHS[lang].overview}`,
    description: page.description,
    inLanguage: lang,
    genre: ["Idle game", "Football", "Sports management"],
    applicationCategory: "Game",
    operatingSystem: "Web browser",
    playMode: ["SinglePlayer", "CoOp"],
    isAccessibleForFree: true,
  };
}

export function InfoPage({ lang, pageKey }: { lang: InfoLang; pageKey: InfoPageKey }) {
  const ui = INFO_UI[lang];
  const page = INFO_PAGES[lang][pageKey];
  const other = otherLang(lang);
  return (
    <div className={styles.shell} lang={lang}>
      <LangSync lang={lang} />
      <a className={styles.skip} href="#inhalt">{ui.skip}</a>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Link className={styles.brand} href="/" aria-label={`${ui.brand}: ${ui.play}`}>
            <span aria-hidden="true">⚽</span> {ui.brand}
          </Link>
          <Link className={styles.language} href={INFO_PATHS[other][pageKey]} hrefLang={other} lang={other} aria-label={ui.otherLanguageName}>{ui.otherLanguage}</Link>
        </div>
        <nav className={styles.nav} aria-label={ui.navLabel}>
          <ul>
            {INFO_PAGE_KEYS.map((key) => (
              <li key={key}><Link href={INFO_PATHS[lang][key]} aria-current={key === pageKey ? "page" : undefined}>{ui.nav[key]}</Link></li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="inhalt" className={styles.main}>
        <article>
          <h1>{page.heading}</h1>
          <p className={styles.lead}>{page.lead}</p>
          <div className={styles.cta}>
            <Link className={styles.play} href="/">{ui.play}</Link>
            <p>{ui.playNote}</p>
          </div>
          {page.sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-h`}>
              <h2 id={`${section.id}-h`}>{section.heading}</h2>
              {section.paragraphs.map((text) => <p key={text}>{text}</p>)}
              {section.list && <ul>{section.list.map((item) => <li key={item}>{item}</li>)}</ul>}
            </section>
          ))}
          {page.faq && <div className={styles.faq}>
            {page.faq.map((item) => (
              <section key={item.question}>
                <h2>{item.question}</h2>
                <p>{item.answer}</p>
              </section>
            ))}
          </div>}
        </article>
        <div className={styles.cta}>
          <Link className={styles.play} href="/">{ui.play}</Link>
        </div>
      </main>
      <footer className={styles.footer}>
        <p>{ui.footer}</p>
        <nav aria-label={ui.navLabel}>
          <ul>
            {INFO_PAGE_KEYS.map((key) => <li key={key}><Link href={INFO_PATHS[lang][key]}>{ui.nav[key]}</Link></li>)}
          </ul>
        </nav>
      </footer>
      {pageKey === "overview" && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(overviewJsonLd(lang)) }} />}
    </div>
  );
}
