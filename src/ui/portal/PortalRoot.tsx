'use client';

import { Suspense, type ReactNode } from 'react';
import { DemoTenantProvider } from '../data/TenantProvider';
import { PortalShell } from './PortalShell';
import { FrameSync } from '../shell/device';
import { useMounted } from '../shell/hooks';
import { Skeleton } from '../components/ui';
import { LiveGate } from '../live/LiveGate';
import { useEffect } from 'react';

function PortalLoading() {
  return (
    <div className="mx-auto max-w-[1240px] p-6">
      <Skeleton className="h-16" />
      <Skeleton className="mt-6 h-72" />
      <div className="mt-6 grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}</div>
    </div>
  );
}

export function PortalRoot({ slug, children }: { slug: string; children: ReactNode }) {
  const mounted = useMounted();
  useEffect(() => {
    document.documentElement.dataset.surface = 'portal';
    return () => {
      delete document.documentElement.dataset.surface;
    };
  }, []);
  if (!mounted) return <PortalLoading />;
  return (
    <LiveGate slug={slug} surface="portal">
      <DemoTenantProvider slug={slug} surface="portal">
        <Suspense fallback={null}>
          <FrameSync />
          <PortalShell>{children}</PortalShell>
        </Suspense>
      </DemoTenantProvider>
    </LiveGate>
  );
}
