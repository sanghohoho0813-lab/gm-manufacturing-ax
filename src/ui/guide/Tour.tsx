'use client';

import { useEffect, useState } from 'react';
import { Button } from '../components/ui';
import { useTenant } from '../data/TenantProvider';

/**
 * 4-step guided tour on the REAL screen. Spotlight = 4 backdrop rectangles around the target so the
 * target stays visible; everything is removed on skip/finish (no ghost overlay, scroll restored).
 */

interface TourStep {
  target: string;
  title: string;
  body: string;
  /** wording for a real (LIVE) workspace — no demo-only controls there */
  live?: { title: string; body: string };
}

const STEPS: TourStep[] = [
  { target: 'sidebar', title: '업무 순서대로 묶은 메뉴', body: '운영 · 고객·매출 · AX·성과 · 관리 4개 묶음입니다. 같은 묶음은 같은 색 아이콘을 씁니다.' },
  { target: 'coach-card', title: '오늘의 AX', body: '실제 업무 기록을 보고 오늘 할 일을 최대 3개까지 이유와 함께 추천합니다.' },
  { target: 'role', title: '역할 바꿔 보기(시연용)', body: '대표·영업·생산·품질·연구원 화면을 바꿔 볼 수 있습니다. 역할마다 보이는 메뉴와 원가 정보가 달라집니다. (실제 보안은 서버 권한으로 처리)', live: { title: '내 계정과 역할', body: '로그인한 계정의 역할에 맞는 메뉴와 정보만 보입니다. 권한은 서버에서 확인합니다.' } },
  { target: 'surface', title: '고객 화면과 왕복', body: '거래처가 쓰는 포털로 이동합니다. 고객이 요청하면 이 화면 업무함에 바로 생깁니다.', live: { title: '고객 요청 업무함', body: '거래처가 포털에서 보낸 요청은 이 화면의 고객 요청 업무함에 바로 생깁니다.' } },
];

export function startTour() {
  window.dispatchEvent(new Event('gmx:tour-start'));
}

export function TourOverlay() {
  const { mode } = useTenant();
  const [step, setStep] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [inMenu, setInMenu] = useState(false);
  useEffect(() => {
    const on = () => setStep(0);
    window.addEventListener('gmx:tour-start', on);
    return () => window.removeEventListener('gmx:tour-start', on);
  }, []);
  useEffect(() => {
    if (step === null) return;
    const find = () => {
      // the same target can exist in the simple summary and the (hidden) full view — use the visible one
      const visible = (x: HTMLElement) => x.offsetParent !== null || getComputedStyle(x).position === 'fixed';
      const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${STEPS[step].target}"]`)).find(visible) ?? null;
      // on a phone the sidebar, role switch and portal link live in the full menu: point at the menu button
      const fallback = el ? null : Array.from(document.querySelectorAll<HTMLElement>('[data-tour-fallback]')).find(visible) ?? null;
      const target = el ?? fallback;
      setInMenu(!el && !!fallback);
      if (target) {
        target.scrollIntoView({ block: 'nearest' });
        setRect(target.getBoundingClientRect());
      } else setRect(null);
    };
    find();
    const t = setTimeout(find, 120);
    window.addEventListener('resize', find);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', find);
    };
  }, [step]);
  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setStep(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step]);
  if (step === null) return null; // runs inside a preview frame too (started from that frame's settings)
  const raw = STEPS[step];
  const s = mode === 'LIVE' && raw.live ? { ...raw, ...raw.live } : raw;
  const pad = 6;
  const r = rect ? { x: rect.left - pad, y: rect.top - pad, w: rect.width + pad * 2, h: rect.height + pad * 2 } : null;
  const shade = 'fixed z-[70] bg-ink/45';
  const popTop = r ? Math.min(window.innerHeight - 200, r.y + r.h + 10) : window.innerHeight / 2 - 90;
  const popLeft = r ? Math.max(12, Math.min(window.innerWidth - 352, r.x)) : window.innerWidth / 2 - 170;
  return (
    <div data-testid="tour" aria-live="polite">
      {r ? (
        <>
          <div className={shade} style={{ left: 0, top: 0, width: '100%', height: Math.max(0, r.y) }} onClick={() => setStep(null)} />
          <div className={shade} style={{ left: 0, top: r.y + r.h, width: '100%', bottom: 0 }} onClick={() => setStep(null)} />
          <div className={shade} style={{ left: 0, top: r.y, width: Math.max(0, r.x), height: r.h }} onClick={() => setStep(null)} />
          <div className={shade} style={{ left: r.x + r.w, top: r.y, right: 0, height: r.h }} onClick={() => setStep(null)} />
          <div className="pointer-events-none fixed z-[80] rounded-xl ring-4 ring-highlight" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
        </>
      ) : (
        <div className={`${shade} inset-0`} onClick={() => setStep(null)} />
      )}
      <div role="dialog" aria-label="가이드 투어" className="fixed z-[90] w-[340px] animate-scale-in rounded-2xl bg-raised p-4 shadow-frame" style={{ top: popTop, left: popLeft }}>
        <div className="text-[0.72rem] font-bold text-primary">가이드 {step + 1}/{STEPS.length}</div>
        <div className="mt-1 text-[0.98rem] font-bold text-ink">{s.title}</div>
        <p className="mt-1 text-[0.84rem] leading-relaxed text-ink-2">{s.body}</p>
        {inMenu && <p className="mt-1 text-[0.74rem] text-muted" data-testid="tour-in-menu">이 화면 크기에서는 ☰ 전체 메뉴 안에 있습니다.</p>}
        {!rect && <p className="mt-1 text-[0.74rem] text-muted">지금 화면에는 이 위치가 보이지 않습니다.</p>}
        <div className="mt-3 flex justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={() => setStep(null)} data-testid="tour-skip">건너뛰기</Button>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0}>이전</Button>
            {step < STEPS.length - 1 ? <Button size="sm" onClick={() => setStep(step + 1)} data-testid="tour-next">다음</Button> : <Button size="sm" onClick={() => setStep(null)} data-testid="tour-done">완료</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}
