'use client';

import { Suspense, type ReactNode } from 'react';
import { DemoTenantProvider } from '../data/TenantProvider';
import { AxShell } from '../shell/AxShell';
import { FrameSync } from '../shell/device';
import { useMounted } from '../shell/hooks';
import { Skeleton } from '../components/ui';
import { LiveGate } from '../live/LiveGate';

export function AppLoading() {
  return (
    <div className="flex min-h-[100dvh]">
      <div className="hidden w-[280px] bg-shell lg:block" />
      <div className="flex-1 p-8">
        <Skeleton className="mb-4 h-10 w-72" />
        <div className="grid gap-4 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}
        </div>
        <Skeleton className="mt-6 h-72" />
      </div>
    </div>
  );
}

export function AxRoot({ slug, children }: { slug: string; children: ReactNode }) {
  const mounted = useMounted();
  if (!mounted) return <AppLoading />;
  return (
    <LiveGate slug={slug} surface="ax">
      <DemoTenantProvider slug={slug} surface="ax">
        <Suspense fallback={null}>
          <FrameSync />
          <AxShell>{children}</AxShell>
        </Suspense>
      </DemoTenantProvider>
    </LiveGate>
  );
}
