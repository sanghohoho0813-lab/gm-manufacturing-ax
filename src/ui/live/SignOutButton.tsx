'use client';

import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useTenant } from '../data/TenantProvider';
import { cx } from '../components/ui';
import { signOut } from './session';

/**
 * LIVE only: end the sign-in on this browser (B-04 — the sign-in now outlives a closed tab, so a shared PC on
 * the shop floor needs a visible way out). A full page load afterwards drops every in-memory screen state.
 * PC: header; phone: the left menu (same action, v5.2 parity).
 */
export function SignOutButton({ variant = 'header', testId = 'live-signout', className }: { variant?: 'header' | 'drawer'; testId?: string; className?: string }) {
  const { mode } = useTenant();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (mode !== 'LIVE') return null;
  return (
    <>
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        setFailed(null);
        const r = await signOut();
        if (r.ok) {
          window.location.assign('/live/login');
          return;
        }
        setPending(false);
        setFailed(r.message);
      }}
      className={cx(
        'press inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-raised text-ink-2',
        variant === 'drawer' ? 'min-h-[44px] w-full justify-center px-3 text-[0.86rem]' : 'h-9 px-2.5 text-[0.78rem]',
        className,
      )}
      data-testid={testId}
    >
      <LogOut className="h-4 w-4" aria-hidden />
      {pending ? '로그아웃 중…' : '로그아웃'}
    </button>
    {failed && <span role="alert" className="text-[0.76rem] text-danger" data-testid={`${testId}-failed`}>{failed}</span>}
    </>
  );
}
