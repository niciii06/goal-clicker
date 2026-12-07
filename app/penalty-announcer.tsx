'use client';
import { useState } from 'react';
import type { CupPenaltyEvent } from './features/types';
import { nextPenaltySpeech } from './penalty-speech';

/**
 * A persistently mounted polite status region (WCAG 4.1.3 Status Messages) that announces every taken penalty once, in the player's language, from the
 * structured shoot-out events. Two instances share the work so that each decision is announced by exactly one region: scope `kick` lives inside the modal
 * dialog and announces every kick that leaves the shoot-out open (outcome plus who acts next); scope `result` lives outside the dialog, always mounted,
 * and announces the kick that decides the shoot-out, which is the moment the dialog disappears and the result takes over. Nothing is announced on
 * mount, on reload, on unrelated renders or when a new shoot-out starts. The sentence sits in a keyed child so an identical sentence twice in a row is announced twice.
 */
export function PenaltyAnnouncer({ events, scope }: { events: readonly CupPenaltyEvent[]; scope: 'kick' | 'result' }) {
  const [seen, setSeen] = useState(() => events[events.length - 1]?.id ?? ''), [text, setText] = useState('');
  const step = nextPenaltySpeech(seen, events);
  if (step) { setSeen(step.id); setText(step.speech && step.speech.decided === (scope === 'result') ? step.speech.text : ''); }
  return <div className="sr-only" data-penalty-announcer={scope} role="status" aria-live="polite" aria-atomic="true"><span key={seen}>{text}</span></div>;
}
