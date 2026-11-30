'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Settings2 } from 'lucide-react';
import { usePrefs, type FontScale } from '../prefs';
import { THEMES } from '@/config/themes';
import { Segmented, cx } from '../components/ui';
import { Drawer, useBackToClose } from '../components/overlay';
import { useTenant } from '../data/TenantProvider';
import { ViewToggle } from './ViewMode';
import { DEVICE_LABEL, DeviceSwitch, useDevice } from './device';
import { startTour } from '../guide/Tour';

/**
 * v5.2 SHARED SCREEN SETTINGS — the same options with the same words on PC, phone, AX and portal:
 * 보기 방식 · 기기 보기 · 테마(7) · 글자 크기 · 화면 움직임 · 도움말/시연 진입점.
 * Opened from the gear in every header (1 tap) and from the top of the full menu. The AX settings
 * screen renders the same panel, so no option can exist on one surface only.
 */
const OPEN = 'gmx:open-settings';
export function openScreenSettings() {
  window.dispatchEvent(new Event(OPEN));
}

export function ScreenSettingsButton({ testId = 'open-settings', tone = 'default', className }: { testId?: string; tone?: 'default' | 'shell'; className?: string }) {
  return (
    <button
      type="button"
      onClick={openScreenSettings}
      className={cx('press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg', tone === 'shell' ? 'text-on-shell hover:bg-on-shell/10' : 'border border-line bg-raised text-ink-2 hover:text-ink', className)}
      aria-label="화면 설정 열기"
      title="화면 설정"
      data-testid={testId}
    >
      <Settings2 className="h-5 w-5" aria-hidden />
    </button>
  );
}

/** One line that tells the current presentation without opening settings. */
export function ViewStatus({ className }: { className?: string }) {
  const { view } = usePrefs();
  const { deviceView, desktop } = useDevice();
  return (
    <span className={cx('text-[0.76rem] text-ink-2', className)} data-testid="view-status">
      <span className={view === 'simple' ? 'font-bold text-[rgb(var(--view-simple-fg))]' : 'font-bold text-[rgb(var(--view-std-fg))]'}>{view === 'simple' ? '간편하게 보기' : '기본 보기'}</span> · {deviceView === 'auto' ? `실제 기기에 맞게(${desktop ? 'PC' : '모바일'})` : DEVICE_LABEL[deviceView]}
    </span>
  );
}

export interface SettingsIds {
  view: string;
  device: string;
  font: string;
  motion: string;
  themePrefix: string;
}
const DRAWER_IDS: SettingsIds = { view: 'ss-view-toggle', device: 'ss-device-switch', font: 'ss-font-scale', motion: 'ss-motion', themePrefix: 'ss-theme-' };

/**
 * `onDone(then)`: the panel's host closes itself FIRST and then runs `then` (navigation, tour…). The
 * host's Back-to-close removes a history entry asynchronously — navigating before that would be undone.
 */
export function ScreenSettingsPanel({ surface, ids = DRAWER_IDS, onDone }: { surface: 'ax' | 'portal'; ids?: SettingsIds; onDone?: (then?: () => void) => void }) {
  const prefs = usePrefs();
  const { mode, member, base } = useTenant();
  const router = useRouter();
  const { desktop, inFrame } = useDevice();
  // existing LIVE limit kept: real customers do not get device previews (only the screen that fits the device)
  const devicePreviewAllowed = !(mode === 'LIVE' && member.role === 'customer');
  const go = (then: () => void) => (onDone ? onDone(then) : then());
  return (
    <div className="space-y-5" data-testid="screen-settings">
      <section aria-labelledby={`${ids.view}-h`}>
        <h3 id={`${ids.view}-h`} className="mb-1 text-[0.92rem] font-bold">보기 방식</h3>
        <p className="mb-2 text-[0.78rem] text-ink-2">간편하게 보기는 오늘 할 일과 핵심 숫자를 먼저 보여 주고, 상세는 펼쳐서 봅니다. 기능·권한·데이터는 같습니다.</p>
        <ViewToggle testId={ids.view} />
      </section>
      <section aria-labelledby={`${ids.device}-h`}>
        <h3 id={`${ids.device}-h`} className="mb-1 text-[0.92rem] font-bold">기기 보기</h3>
        {devicePreviewAllowed ? (
          <>
            <DeviceSwitch variant="full" testId={ids.device} />
            <p className="mt-2 text-[0.76rem] text-muted">
              {inFrame
                ? '미리보기 안에서 고르면 바깥 화면이 바뀝니다(미리보기 안에 미리보기를 만들지 않습니다).'
                : desktop
                  ? 'PC에서는 ‘실제 기기에 맞게 보기’와 ‘PC 보기’가 같습니다. 모바일·PC+모바일은 실제 390px 화면을 함께 보여 줍니다.'
                  : '휴대폰에서는 ‘실제 기기에 맞게 보기’와 ‘모바일 보기’가 같습니다. PC 보기는 실제 1280px 화면을 축소해 보여 주고, PC+모바일은 두 화면을 탭으로 비교합니다.'}{' '}
              어떤 보기에서도 위쪽 막대의 ‘미리보기 종료’로 돌아올 수 있습니다.
            </p>
          </>
        ) : (
          <p className="text-[0.8rem] text-ink-2">운영 고객 화면에서는 기기 미리보기를 제공하지 않습니다 — 지금 기기에 맞는 화면으로 보입니다.</p>
        )}
      </section>
      <section aria-labelledby={`${ids.themePrefix}h`}>
        <h3 id={`${ids.themePrefix}h`} className="mb-2 text-[0.92rem] font-bold">테마 (7가지)</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="테마">
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={prefs.theme === t.id} onClick={() => prefs.set({ theme: t.id })} className={cx('press flex items-center gap-3 rounded-xl border p-2.5 text-left', prefs.theme === t.id ? 'border-primary ring-2 ring-primary/25' : 'border-line')} data-testid={`${ids.themePrefix}${t.id}`}>
              <span className="flex h-7 w-16 shrink-0 overflow-hidden rounded-md ring-1 ring-line" aria-hidden>{t.swatch.map((c) => <span key={c} className="flex-1" style={{ background: c }} />)}</span>
              <span className="min-w-0 text-[0.84rem] font-medium">{t.name}{prefs.theme === t.id && <span className="ml-1 text-[0.72rem] text-primary">· 사용 중</span>}</span>
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3 className="mb-2 text-[0.92rem] font-bold">글자 크기</h3>
        <Segmented<FontScale> testId={ids.font} value={prefs.font} onChange={(v) => prefs.set({ font: v })} options={[{ value: 'sm', label: '작게' }, { value: 'md', label: '기본' }, { value: 'lg', label: '크게' }]} />
      </section>
      <section>
        <h3 className="mb-2 text-[0.92rem] font-bold">화면 움직임</h3>
        <Segmented testId={ids.motion} value={prefs.reducedMotion ? 'reduced' : 'full'} onChange={(v) => prefs.set({ reducedMotion: v === 'reduced' })} options={[{ value: 'full', label: '기본' }, { value: 'reduced', label: '움직임 줄이기' }]} />
        <p className="mt-1 text-[0.74rem] text-muted">장식 애니메이션을 줄이고 상태 변화 표시는 유지합니다. PC·모바일·미리보기에 같이 적용됩니다.</p>
      </section>
      <section>
        <h3 className="mb-2 text-[0.92rem] font-bold">{mode === 'DEMO' ? '도움말·시연' : '도움말'}</h3>
        <div className="flex flex-wrap gap-2">
          {surface === 'ax' ? (
            <>
              <button type="button" className="press rounded-lg border border-line px-3 py-2 text-[0.82rem]" onClick={() => go(() => { router.push(`${base}/ax`); setTimeout(startTour, 400); })} data-testid="ss-tour">화면 안내 시작</button>
              <button type="button" className="press rounded-lg border border-line px-3 py-2 text-[0.82rem]" onClick={() => go(() => router.push(`${base}/ax/guide`))}>{mode === 'DEMO' ? '시연·도입 가이드' : '도입 가이드'}</button>
              <button type="button" className="press rounded-lg border border-line px-3 py-2 text-[0.82rem]" onClick={() => go(() => router.push(`${base}/ax/settings`))}>전체 설정 화면</button>
            </>
          ) : (
            <>
              <button type="button" className="press rounded-lg border border-line px-3 py-2 text-[0.82rem]" onClick={() => go(() => router.push(`${base}/portal/request/inquiry`))}>담당자에게 문의</button>
              <button type="button" className="press rounded-lg border border-line px-3 py-2 text-[0.82rem]" onClick={() => go(() => window.dispatchEvent(new Event('gmx:open-future')))}>향후 확장 기능 보기</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** Mounted once per shell: opens the shared panel from any gear / menu entry. */
export function ScreenSettingsHost({ surface }: { surface: 'ax' | 'portal' }) {
  const [open, setOpen] = useState(false);
  const { deviceView } = usePrefs();
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  // a new device view changes the whole stage: close the panel so it never covers the preview or its controls
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setOpen(false);
  }, [deviceView]);
  // the browser Back button closes the settings panel as well (one entry while open)
  const closeThen = useBackToClose(open, () => setOpen(false));
  return (
    <Drawer open={open} onClose={() => closeThen()} title={<span className="inline-flex items-center gap-2"><Settings2 className="h-5 w-5" aria-hidden /> 화면 설정</span>} testId="settings-drawer">
      <ScreenSettingsPanel surface={surface} onDone={(then) => closeThen(then)} />
    </Drawer>
  );
}
