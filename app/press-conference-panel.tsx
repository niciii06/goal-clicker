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

/** A keyboard (or other non pointer) answer waiting for its result: the answer button that had focus and the match it belongs to. */
type PendingFocus = { matchId: string; button: HTMLButtonElement; stop: () => void; timer?: number };

export function PressConferencePanel({ features, busy, reward, onAnswer, format }: { features: GameFeatures; busy: boolean; reward: number; onAnswer: (matchId: string, questionId: string, answerIndex: number) => void | Promise<unknown>; format: (value: number) => string }) {
  const cup = features.cup, press = features.press, club = features.club.name;
  const conference = !cup.active && cup.careerMatchId ? getPressConference(press, cup, club) : null;
  const answered = !cup.active && cup.careerMatchId && press.last?.matchId === cup.careerMatchId ? press.last : undefined;
  const showsResult = !conference && Boolean(answered);
  // Focus: when a keyboard answer succeeds, the answer button that had focus disappears and the focus would fall to the page. Then, and only then, it moves once to the answer shown here.
  // Pointer and touch answers, failed answers, a reload and other matches never move focus; neither does an answer after the person already moved on.
  const pending = useRef<PendingFocus | null>(null), resultRef = useRef<HTMLQuoteElement>(null);
  useEffect(() => () => pending.current?.stop(), []);
  useEffect(() => {
    const wait = pending.current;
    if (!wait || !showsResult || wait.matchId !== cup.careerMatchId) return;
    pending.current = null; wait.stop();
    const active = document.activeElement;
    if (!wait.button.isConnected && (!active || active === document.body || active === document.documentElement)) resultRef.current?.focus();
  }, [showsResult, cup.careerMatchId]);
  function activate(event: { detail: number; currentTarget: HTMLButtonElement }, matchId: string, questionId: string, answerIndex: number) {
    pending.current?.stop(); pending.current = null;
    const keyboard = event.detail === 0; // a click from Enter, Space or assistive technology has no pointer press count
    if (keyboard) {
      const button = event.currentTarget;
      const clear = () => { if (pending.current === wait) { pending.current = null; wait.stop(); } };
      const moved = (focusEvent: FocusEvent) => { if (focusEvent.relatedTarget) clear(); };
      button.addEventListener('blur', moved); document.addEventListener('pointerdown', clear, true);
      const wait: PendingFocus = { matchId, button, stop: () => { button.removeEventListener('blur', moved); document.removeEventListener('pointerdown', clear, true); window.clearTimeout(wait.timer); } };
      pending.current = wait;
      // A rejected answer ends the wish at once. A call that ends without a visible result (nothing was saved) gets a short grace period for the screen to catch up, then the wish ends too.
      const answerCall = Promise.resolve(onAnswer(matchId, questionId, answerIndex));
      answerCall.then(() => { if (pending.current === wait) wait.timer = window.setTimeout(clear, RESULT_GRACE_MS); }, clear);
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
