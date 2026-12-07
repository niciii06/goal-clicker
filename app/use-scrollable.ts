'use client';
import { useEffect, useState } from 'react';

/**
 * One shared watch on the document head (children only, not the page): a stylesheet that is added, removed or finished loading can change the size of children without
 * any attribute, text or box of the scroll region changing (a fixed box keeps its size and a child of a ResizeObserver can stay silent). A link reports its end with a
 * load event that does not bubble, so the head listens in the capture phase. It runs while at least one region exists and does nothing otherwise.
 */
const headListeners = new Set<() => void>();
let headObserver: MutationObserver | undefined;
const headChanged = () => { for (const listener of Array.from(headListeners)) listener(); };
function watchHead(listener: () => void) {
  if (typeof document === 'undefined' || !document.head) return () => undefined;
  if (!headListeners.size) {
    if (typeof MutationObserver !== 'undefined') { headObserver = new MutationObserver(headChanged); headObserver.observe(document.head, { childList: true }); }
    document.head.addEventListener('load', headChanged, true); document.head.addEventListener('error', headChanged, true);
  }
  headListeners.add(listener);
  return () => {
    headListeners.delete(listener);
    if (!headListeners.size) { headObserver?.disconnect(); headObserver = undefined; document.head.removeEventListener('load', headChanged, true); document.head.removeEventListener('error', headChanged, true); }
  };
}

/**
 * Tells whether an element really scrolls (its content is taller than its box). A scroll region should be a keyboard stop only then: Chromium makes every
 * scroller focusable by itself, WebKit and Firefox do not, so the region carries `tabIndex={0}` while it overflows and no tab stop otherwise.
 * The check runs without polling:
 * - after the first layout (two animation frames after the element is attached), because the observers below report the first size before WebKit has finished
 *   laying out the children, and a fixed box then never reports a change;
 * - when the element's own box changes (width, text size, viewport) and when the layout of its direct children changes while the box stays fixed;
 * - when its content changes (children added or removed, text edited) and when a class or style attribute inside it changes, which also covers inline children
 *   (a ResizeObserver reports no size for them) and a font change of a child only;
 * - when a stylesheet is added, removed or has loaded in the document head (shared, see watchHead), because that can resize children while the fixed box and the
 *   subtree attributes stay the same;
 * - when fonts finish loading (document.fonts) and when the page has loaded, because a font swap rewraps text without touching a fixed box;
 * - on a window resize.
 * Only this element and its own subtree are observed, never the page.
 */
export function useScrollable<T extends HTMLElement>() {
  const [el, attach] = useState<T | null>(null), [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    if (!el) return;
    let alive = true;
    const measure = () => { if (alive) setScrollable(el.scrollHeight > el.clientHeight + 1); };
    // Observing starts with a first callback, so the initial state is measured too. The element and its direct children are watched; a child grows when its
    // text does, even if the scroll box itself keeps its size. Children that come and go are re-registered by the content observer.
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    const watch = () => { if (!resize) return; resize.disconnect(); resize.observe(el); for (const child of Array.from(el.children)) resize.observe(child); };
    watch();
    const content = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver((records) => { if (records.some((r) => r.type === 'childList' && r.target === el)) watch(); measure(); });
    content?.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    window.addEventListener('resize', measure);
    // One measurement after the first layout and one when the fonts are in; neither repeats.
    // A stylesheet takes effect on the next style pass: measure now and once after the following frames.
    const afterHead = () => { measure(); if (typeof requestAnimationFrame === 'function') { cancelAnimationFrame(headFrame); headFrame = requestAnimationFrame(() => { headFrame = requestAnimationFrame(measure); }); } };
    let headFrame = 0;
    const unwatchHead = watchHead(afterHead);
    let outer = 0, inner = 0;
    if (typeof requestAnimationFrame === 'function') outer = requestAnimationFrame(() => { inner = requestAnimationFrame(measure); });
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.ready.then(measure, () => undefined);
    fonts?.addEventListener?.('loadingdone', measure);
    const onLoad = () => measure();
    if (typeof document !== 'undefined' && document.readyState !== 'complete') window.addEventListener('load', onLoad, { once: true });
    if (!resize) measure();
    return () => { alive = false; unwatchHead(); if (headFrame) cancelAnimationFrame(headFrame); resize?.disconnect(); content?.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('load', onLoad); fonts?.removeEventListener?.('loadingdone', measure); if (outer) cancelAnimationFrame(outer); if (inner) cancelAnimationFrame(inner); };
  }, [el]);
  return { attach, scrollable, tabIndex: scrollable ? 0 : undefined } as const;
}
