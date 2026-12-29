import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import './globals.css';
import { PrefsProvider, PREFS_BOOT_SCRIPT } from '@/ui/prefs';
import { ToastProvider } from '@/ui/components/overlay';

export const metadata: Metadata = {
  title: { default: 'GM MANUFACTURING INTELLIGENCE', template: '%s · GM MANUFACTURING INTELLIGENCE' },
  description: '제조기업 AX + 소재 R&D + B2B 고객 플랫폼 통합 시연 샘플 — 미래에이아이랩(MIRAE AI LAB)',
  applicationName: 'GM MANUFACTURING INTELLIGENCE',
  robots: { index: false, follow: false },
  openGraph: { title: 'GM MANUFACTURING INTELLIGENCE', description: '제조 AX 통합 시연 샘플 (제안·시연용)', type: 'website', locale: 'ko_KR' },
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0B1830',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // per-request script nonce from src/middleware.ts (CSP without script 'unsafe-inline'); reading
  // headers makes every page render per request, which a nonce requires
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="ko" data-theme="t1" data-font="md" suppressHydrationWarning>
      <head>
        {/* build identity for deploy parity checks (Q24): commit + build time, no secrets */}
        <meta name="gmx-build" content={`${process.env.NEXT_PUBLIC_BUILD_SHA ?? 'unknown'} ${process.env.NEXT_PUBLIC_BUILD_TIME ?? ''}`} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: PREFS_BOOT_SCRIPT }} />
      </head>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-raised focus:px-3 focus:py-2">본문으로 건너뛰기</a>
        <PrefsProvider>
          <ToastProvider>{children}</ToastProvider>
        </PrefsProvider>
      </body>
    </html>
  );
}
