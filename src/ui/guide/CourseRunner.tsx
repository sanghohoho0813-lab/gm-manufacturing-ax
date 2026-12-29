'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, MousePointerClick, Presentation, X } from 'lucide-react';
import { COURSES } from '@/config/demoCourse';
import { Button, cx } from '../components/ui';
import { useInFrame } from '../shell/hooks';
import { usePrefs } from '../prefs';

/**
 * Consultant demo course runner (Presentation mode). Navigates through REAL routes; state lives in
 * sessionStorage so it survives navigation between AX and the customer portal.
 */

const KEY = 'gmx:course:v1';
interface CourseState {
  slug: string;
  step: number;
  startedAt: number;
  /** the view mode before the course first switched it (put back when the course ends) */
  viewBefore?: 'standard' | 'simple';
}

function read(): CourseState | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as CourseState) : null;
  } catch {
    return null;
  }
}
function write(s: CourseState | null) {
  try {
    if (s) window.sessionStorage.setItem(KEY, JSON.stringify(s));
    else window.sessionStorage.removeItem(KEY);
    window.dispatchEvent(new Event('gmx:course'));
  } catch {
    /* ignore */
  }
}

export function startCourse(slug: string, push: (p: string) => void) {
  const steps = COURSES[slug];
  if (!steps) return;
  write({ slug, step: 0, startedAt: Date.now() });
  push(steps[0].path);
}

export function CourseRunner() {
  const router = useRouter();
  const inFrame = useInFrame();
  const [state, setState] = useState<CourseState | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // on phones the card starts folded (title + navigation only) so it never covers the screen being shown
  const [mini, setMini] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  useEffect(() => {
    const sync = () => setState(read());
    sync();
    window.addEventListener('gmx:course', sync);
    return () => window.removeEventListener('gmx:course', sync);
  }, []);
  useEffect(() => {
    if (!state) return;
    const tick = () => setElapsed(Math.floor((Date.now() - state.startedAt) / 1000));
    tick(); // continue from the stored start time immediately (no 0:00 flash when switching AX ↔ portal)
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [state]);
  const { view, set: setPrefs } = usePrefs();
  const [tryMsg, setTryMsg] = useState<string | null>(null);
  useEffect(() => setTryMsg(null), [state?.step]);
  /** ends the course and puts the view mode back the way the presenter had it */
  const finish = useCallback(() => {
    if (state?.viewBefore) setPrefs({ view: state.viewBefore });
    write(null);
  }, [state, setPrefs]);
  const go = useCallback(
    (step: number) => {
      if (!state) return;
      const steps = COURSES[state.slug];
      if (step < 0 || step >= steps.length) return;
      const next = { ...state, step };
      write(next);
      router.push(steps[step].path);
    },
    [state, router],
  );
  if (!state || inFrame) return null;
  const steps = COURSES[state.slug];
  if (!steps) return null;
  const s = steps[state.step];
  const t = s.try;
  const total = steps.reduce((a, b) => a + b.seconds, 0);
  return (
    <div className="course-runner no-print fixed bottom-20 left-3 right-3 z-[45] md:left-6 md:right-auto md:w-[400px] lg:bottom-6" data-testid="course-runner" role="region" aria-label="시연 코스">
      <div className="animate-fade-up overflow-hidden rounded-2xl border border-line bg-raised shadow-frame">
        <div className="flex items-center justify-between bg-shell px-4 py-2.5 text-on-shell">
          <div className="flex items-center gap-2 text-[0.8rem] font-bold">
            <Presentation className="h-4 w-4 text-wordmark" />
            시연 코스 {state.step + 1}/{steps.length}
          </div>
          <div className="flex items-center gap-2">
            <span className={cx('num text-[0.74rem]', elapsed > total + 60 ? 'text-wordmark' : 'text-on-shell-muted')}>
              {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} / 약 {Math.round(total / 60)}분
            </span>
            <button onClick={() => setMini((v) => !v)} className="press rounded px-1.5 py-0.5 text-[0.72rem] hover:bg-on-shell/10" aria-expanded={!mini} data-testid="course-fold">{mini ? '펼치기' : '접기'}</button>
            <button onClick={finish} className="press rounded p-1 hover:bg-on-shell/10" aria-label="시연 코스 종료" data-testid="course-exit">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[0.95rem] font-bold text-ink">{s.title}</div>
          {!mini && <p className="mt-1 text-[0.82rem] leading-relaxed text-ink-2">{s.talk}</p>}
          <ul className={cx('mt-2 flex flex-wrap gap-1.5', mini && 'hidden')}>
            {s.show.map((x) => (
              <li key={x} className="rounded-full bg-soft px-2.5 py-0.5 text-[0.72rem] text-ink-2">{x}</li>
            ))}
          </ul>
          {t && (
            <div className="mt-3">
              <Button
                size="sm"
                variant="secondary"
                className="min-h-[44px] w-full justify-center"
                icon={<MousePointerClick className="h-4 w-4" aria-hidden />}
                onClick={() => {
                  if (t.kind === 'view') {
                    const target = view === t.view ? (t.view === 'simple' ? 'standard' : 'simple') : t.view;
                    if (!state.viewBefore) write({ ...state, viewBefore: view });
                    setPrefs({ view: target });
                    return;
                  }
                  // press the real button on this screen (the first one that is visible)
                  const el = [...document.querySelectorAll<HTMLElement>(`[data-testid="${t.target}"]`)].find((x) => x.offsetParent !== null);
                  if (!el) return setTryMsg(`이 화면·역할에는 이 버튼이 없습니다(${t.role} 화면에서 보입니다).`);
                  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
                  el.click();
                }}
                data-testid="course-try"
              >
                {t.kind === 'view' && view === t.view ? '기본 보기로 되돌리기' : t.label}
              </Button>
              {!mini && <p className="mt-1 text-[0.72rem] text-muted" data-testid="course-try-note">{t.note}</p>}
              {tryMsg && <p className="mt-1 text-[0.74rem] text-warning" role="status">{tryMsg}</p>}
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-2">
            <Button size="sm" variant="secondary" onClick={() => go(state.step - 1)} disabled={state.step === 0} icon={<ChevronLeft className="h-4 w-4" />}>이전</Button>
            <div className="flex gap-1">{steps.map((_, i) => <span key={i} className={cx('h-1.5 w-4 rounded-full', i <= state.step ? 'bg-primary' : 'bg-line')} />)}</div>
            {state.step < steps.length - 1 ? (
              <Button size="sm" onClick={() => go(state.step + 1)} data-testid="course-next">다음 <ChevronRight className="h-4 w-4" /></Button>
            ) : (
              <Button size="sm" onClick={finish} data-testid="course-done">완료</Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
