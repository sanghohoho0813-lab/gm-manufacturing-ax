'use client';

import { cx } from '../components/ui';
import { formatClock, useClock } from './hooks';

/**
 * v5.2 header clock: 연·월·일·요일·HH:mm:ss, Asia/Seoul, 24h, updated every second. Always the full
 * form (`2026.11.30 (월) 12:40:08`) — never only inside a menu, never cut. Not a live region (screen
 * readers are not told the time every second). Rendered after mount (no hydration mismatch).
 */
export function HeaderClock({ className, testId = 'header-clock', tone = 'default' }: { className?: string; testId?: string; tone?: 'default' | 'shell' }) {
  const d = useClock();
  const c = d ? formatClock(d) : null;
  return (
    <span
      className={cx('num inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[0.8rem]', tone === 'shell' ? 'text-on-shell' : 'text-ink-2', className)}
      aria-label={c ? `현재 날짜와 시각 ${c.date} ${c.time}` : '현재 날짜와 시각'}
      data-testid={testId}
    >
      {/* reserve the width before mount so the header does not jump */}
      <span className="font-medium">{c ? c.date : '0000.00.00 ( )'}</span>
      <span className={tone === 'shell' ? 'text-on-shell-muted' : 'text-muted'}>{c ? c.time : '00:00:00'}</span>
    </span>
  );
}
