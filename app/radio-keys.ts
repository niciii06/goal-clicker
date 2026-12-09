import type { KeyboardEvent } from "react";

/**
 * Conventional keyboard use of a group of radio buttons (WAI-ARIA radio group, Apple HIG Accessibility: every control works without a
 * pointer): the arrow keys move to the next or previous option and choose it, Home and End jump to the ends. The group uses a roving
 * tab stop (only the chosen option is reached with Tab), so the keys are the way inside. Choosing is the option's own click handler, so
 * settings and translations behave exactly as with a tap.
 */
export function handleRadioKeys(event: KeyboardEvent<HTMLElement>) {
  const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])'));
  const index = radios.findIndex((radio) => radio === document.activeElement);
  if (index < 0 || radios.length < 2) return;
  let next: number;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % radios.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + radios.length) % radios.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = radios.length - 1;
  else return;
  event.preventDefault();
  event.stopPropagation();
  radios[next].focus();
  radios[next].click();
}
