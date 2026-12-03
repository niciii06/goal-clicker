"use client";

import { useEffect } from "react";
import type { InfoLang } from "./info-content";

/**
 * The server writes the right lang into the HTML of a page that is opened directly. When a visitor moves between the German and
 * English pages without a reload, the root layout stays as it was, so this keeps the attribute in step and puts it back when the
 * visitor leaves the page (the game sets its own language).
 */
export function LangSync({ lang }: { lang: InfoLang }) {
  useEffect(() => {
    const root = document.documentElement;
    const before = root.lang;
    root.lang = lang;
    return () => { root.lang = before === lang ? "de" : before; };
  }, [lang]);
  return null;
}
