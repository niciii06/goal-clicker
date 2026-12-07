"use client";
import { useEffect, useRef } from 'react';
import { fanMoodLabel, fillPressText, getPressConference, PRESS_QUESTIONS } from './press-conference';
import type { CupState, GameFeatures } from './feature-data';
import { currentLocale, localizeText, t } from './i18n/runtime';
import type { MessageKey } from './i18n/translate';

// Questions and answers stay German in the game data (co-op server, saved answer); they are shown in the current
// language by question id (app/i18n/messages/press.*.ts). German shows exactly the text the game built.
function shown(german: string, key: string, cup: CupState, clubName: string) {
  if (currentLocale() === 'de') return german;
  return fillPressText(t(key as MessageKey), cup, clubName, t('press.noOpponent'));
}

/** The saved answer of this match in the current language: found by its question and the German text it was built from. */
function shownAnswer(answered: { questionId: string; answer: string }, cup: CupState, clubName: string) {
  const question = PRESS_QUESTIONS.find((item) => item.id === answered.questionId);
  const index = question?.answers.findIndex((answer) => fillPressText(answer.text, cup, clubName) === answered.answer) ?? -1;
  return question && index >= 0 ? shown(answered.answer, `press.a.${question.id}.${index}`, cup, clubName) : answered.answer;
}

const RESULT_GRACE_MS = 1500;

/** What a local answer action reports once the game accepted it: exactly which answer it saved. Nothing (or a rejection) means nothing was saved by this action. */
export type PressAck = { matchId: string; questionId: string; answerIndex: number };

/** A keyboard (or other non pointer) answer waiting for its result. `expected` is the saved text of the answer that was pressed; `acked` is set only when the local action reported that it saved that answer. */
type PendingFocus = { matchId: string; questionId: string; expected: string; acked: boolean; button: HTMLButtonElement; stop: () => void; timer?: number };

export function PressConferencePanel({ features, busy, reward, onAnswer, format }: { features: GameFeatures; busy: boolean; reward: number; onAnswer: (matchId: string, questionId: string, answerIndex: number) => void | PressAck | null | Promise<PressAck | null | void>; format: (value: number) => string }) {
  const cup = features.cup, press = features.press, club = features.club.name;
  const conference = !cup.active && cup.careerMatchId ? getPressConference(press, cup, club) : null;
  const answered = !cup.active && cup.careerMatchId && press.last?.matchId === cup.careerMatchId ? press.last : undefined;
  // Focus: when a keyboard answer succeeds, the answer button that had focus disappears and the focus would fall to the page. Then, and only then, it moves once to the answer shown here.
  // It moves only for the answer this very action saved: the local action must have reported it (same match, question and answer) and the shown result must be that answer. A result that came from
  // elsewhere (another player, a poll), a failed or empty action, pointer and touch answers, a reload, other matches and a person who already moved on never move focus.
  const pending = useRef<PendingFocus | null>(null), resultRef = useRef<HTMLQuoteElement>(null), latest = useRef({ answered, matchId: cup.careerMatchId });
  useEffect(() => () => pending.current?.stop(), []);
  const check = () => {
    const wait = pending.current, shown = latest.current.answered;
    if (!wait || !shown || shown.matchId !== wait.matchId) return;
    if (shown.questionId !== wait.questionId || shown.answer !== wait.expected) { pending.current = null; wait.stop(); return; } // another answer won
    if (!wait.acked || latest.current.matchId !== wait.matchId) return; // the result is this answer, but this action has not reported it (yet)
    pending.current = null; wait.stop();
    const active = document.activeElement;
    if (!wait.button.isConnected && (!active || active === document.body || active === document.documentElement)) resultRef.current?.focus();
  };
  useEffect(() => { latest.current = { answered, matchId: cup.careerMatchId }; check(); });
  function activate(event: { detail: number; currentTarget: HTMLButtonElement }, matchId: string, questionId: string, answerIndex: number) {
    pending.current?.stop(); pending.current = null;
    const keyboard = event.detail === 0; // a click from Enter, Space or assistive technology has no pointer press count
    if (keyboard) {
      const button = event.currentTarget;
      const clear = () => { if (pending.current === wait) { pending.current = null; wait.stop(); } };
      const moved = (focusEvent: FocusEvent) => { if (focusEvent.relatedTarget) clear(); };
      button.addEventListener('blur', moved); document.addEventListener('pointerdown', clear, true);
      const source = PRESS_QUESTIONS.find((item) => item.id === questionId)?.answers[answerIndex];
      const wait: PendingFocus = { matchId, questionId, expected: source ? fillPressText(source.text, cup, club) : '', acked: false, button, stop: () => { button.removeEventListener('blur', moved); document.removeEventListener('pointerdown', clear, true); window.clearTimeout(wait.timer); } };
      pending.current = wait;
      // A rejected action, or one that does not report this answer as saved, ends the wish at once. A reported answer whose result has not reached the screen yet gets a short grace period.
      Promise.resolve(onAnswer(matchId, questionId, answerIndex)).then((ack) => {
        if (pending.current !== wait) return;
        if (!ack || ack.matchId !== matchId || ack.questionId !== questionId || ack.answerIndex !== answerIndex) { clear(); return; }
        wait.acked = true; wait.timer = window.setTimeout(clear, RESULT_GRACE_MS); check();
      }, clear);
      return;
    }
    void onAnswer(matchId, questionId, answerIndex);
  }
  if (cup.active || !cup.careerMatchId) return null;
  if (!conference && !answered) return null;
  const mood = <div className="fan-mood" aria-label={t('press.fanMoodAria', { mood: press.fanMood })}><span>{t('press.fanMood')}</span><div className="fan-mood-bar"><i style={{ width: `${press.fanMood}%` }} /></div><b>{localizeText(fanMoodLabel(press.fanMood))}</b></div>;
  if (!conference && answered) {
    return <section className="press-conference answered" aria-label={t('press.title')}>
      <p className="eyebrow">{t('press.answeredEyebrow')}</p>
      <blockquote ref={resultRef} tabIndex={-1}>«{shownAnswer(answered, cup, club)}»</blockquote>
      <p className="press-effect">{t('press.effect', { mood: `${answered.mood >= 0 ? '+' : ''}${answered.mood}` })}</p>
      {mood}
    </section>;
  }
  const id = conference!.question.id;
  return <section className="press-conference" aria-label={t('press.title')}>
    <p className="eyebrow">{t('press.rewardEyebrow', { reward: format(reward) })}</p>
    <h3>{shown(conference!.text, `press.q.${id}`, cup, club)}</h3>
    <div className="press-answers">{conference!.answers.map((answer) => <button type="button" key={answer.index} disabled={busy} onClick={(event) => activate(event, conference!.matchId, id, answer.index)}>{shown(answer.text, `press.a.${id}.${answer.index}`, cup, club)}</button>)}</div>
    {mood}
    <p className="press-hint">{t('press.hint')}</p>
  </section>;
}
