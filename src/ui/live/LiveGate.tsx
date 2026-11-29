'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { APP_MODE } from '@/config/mode';

/**
 * DEMO builds render the demo providers. LIVE builds never fall back to demo storage: the demo
 * routes are blocked and the user is sent to the authenticated live workspace.
 */
export function LiveGate({ children }: { slug: string; surface: 'ax' | 'portal'; children: ReactNode }) {
  if (APP_MODE === 'LIVE') {
    return (
      <main id="main" className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-[1.4rem] font-bold">운영(LIVE) 모드에서는 시연 화면을 사용할 수 없습니다</h1>
        <p className="max-w-md text-ink-2">운영 데이터는 로그인 후 회사 전용 작업공간에서만 볼 수 있습니다. 시연 데이터 초기화·역할 전환·기업 유형 전환은 운영 모드에서 비활성화됩니다.</p>
        <Link href="/live/login" className="rounded-xl bg-primary px-4 py-2.5 text-on-primary">운영 로그인으로 이동</Link>
      </main>
    );
  }
  return <>{children}</>;
}
