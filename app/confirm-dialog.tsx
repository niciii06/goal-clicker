"use client";

import { useEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { t } from "./i18n/runtime";

/**
 * A modal dialog keeps the keyboard inside: focus moves in on open, Tab wraps around, Escape closes,
 * and focus returns to the element that had it before.
 *
 * `initialFocus`: a static element of the dialog (its heading with tabIndex -1) that takes the focus on open
 * instead of the first button. For a dialog that opens by itself and offers a choice that cannot be undone,
 * so Enter or Space right after it appears triggers nothing (WAI-ARIA dialog pattern). From there Tab goes
 * to the first and Shift+Tab to the last action.
 */
export function useDialogFocus(open: boolean, dialogRef: RefObject<HTMLElement | null>, onClose: () => void, initialFocus?: RefObject<HTMLElement | null>) {
  const closeRef = useRef(onClose);
  const initialRef = useRef(initialFocus);
  useEffect(() => { closeRef.current = onClose; initialRef.current = initialFocus; });
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => [...(dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex='-1'])") ?? [])].filter((element) => element.offsetParent !== null && element.tabIndex >= 0); // options of a radio group with a roving tab stop are not Tab stops
    const start = initialRef.current?.current;
    // preventScroll: a scrolling dialog keeps its top (kicker and heading) in view.
    if (start && dialogRef.current?.contains(start)) start.focus({ preventScroll: true });
    else focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      const inside = dialogRef.current?.contains(active);
      // Focus inside but on no action (the heading): Tab enters at the first, Shift+Tab at the last action.
      const onAction = active instanceof HTMLElement && items.includes(active);
      if (event.shiftKey && (active === first || !inside || !onAction)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (active === last || !inside || !onAction)) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); opener?.focus(); };
  }, [open, dialogRef]);
}

/** Asks before an action the player might regret. The safe choice comes first and has the focus. */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = t("confirm.cancel"), onConfirm, onCancel }: { title: string; children?: ReactNode; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; onCancel: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(true, dialogRef, onCancel);
  // The header blurs its background, which would trap a fixed dialog inside it; the dialog lives on <body>.
  return createPortal(<div className="account-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <div ref={dialogRef} className="account-dialog confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby={children ? "confirm-dialog-description" : undefined}>
      <h2 id="confirm-dialog-title">{title}</h2>
      {children && <div id="confirm-dialog-description">{children}</div>}
      <div className="confirm-dialog-actions">
        <button type="button" className="mode-secondary" onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className="mode-primary" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </div>
  </div>, document.body);
}
