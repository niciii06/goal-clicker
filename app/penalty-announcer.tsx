'use client';
import { useState } from 'react';

/**
 * One persistently mounted polite status region for the penalty shoot-out. It is announced once per taken penalty (the outcome sentence plus who acts next),
 * never when the dialog opens and never on unrelated re-renders: the text only changes when the number of taken penalties changes. The text sits in a keyed child, so an
 * identical sentence twice in a row is announced twice.
 */
export function PenaltyAnnouncer({ taken, outcome, next }: { taken: number; outcome: string; next: string }) {
  const [seen, setSeen] = useState(taken), [text, setText] = useState('');
  if (taken !== seen) { setSeen(taken); setText(`${outcome} ${next}`); }
  return <div className="sr-only" role="status" aria-live="polite" aria-atomic="true"><span key={seen}>{text}</span></div>;
}
