'use client';

import { Suspense, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { APP_MODE } from '@/config/mode';
import { AxShell } from '../shell/AxShell';
import { PortalShell } from '../portal/PortalShell';
import { AxRouter } from '../ax/AxRouter';
import { PortalRouter } from '../portal/PortalRouter';
import { FrameSync } from '../shell/device';
import { useMounted } from '../shell/hooks';
import { Button, Card, ErrorBox, Field, Input, Notice, Select } from '../components/ui';
import { LiveTenantProvider } from './LiveTenantProvider';
import { api, authConfigured, signIn, signOut, useSessionEmail, type ApiError } from './session';

const TENANT_KEY = 'gmx:live:tenant:v1';

function selectedTenant(): string | undefined {
  try {
    return window.sessionStorage.getItem(TENANT_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="flex min-h-[100dvh] items-center justify-center bg-canvas p-5">
      <div className="w-full max-w-md">
        <div className="mb-5 text-center">
          <div className="text-[0.8rem] font-bold tracking-wide text-primary">GM MANUFACTURING INTELLIGENCE · LIVE</div>
          <div className="mt-1 text-[0.78rem] text-muted">MIRAE AI LAB</div>
        </div>
        {children}
      </div>
    </main>
  );
}

function DemoBuildNotice() {
  return (
    <Frame>
      <Card className="p-6 text-center">
        <h1 className="text-[1.2rem] font-bold">운영(LIVE) 화면은 운영 빌드에서만 열립니다</h1>
        <p className="mt-2 text-[0.88rem] text-ink-2">이 배포는 시연(DEMO) 모드입니다. 시연 화면은 브라우저 안의 가상 데이터만 사용하며 서버 DB에 접근하지 않습니다.</p>
        <Link href="/" className="mt-4 inline-block rounded-xl bg-primary px-4 py-2.5 text-on-primary">시연 화면으로</Link>
      </Card>
    </Frame>
  );
}

interface Membership {
  slug: string;
  type: string;
  companyName: string;
  memberId: string;
  role: string;
  customerId: string | null;
  name: string;
}

export function LiveLogin() {
  const mounted = useMounted();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [memberships, setMemberships] = useState<Membership[] | null>(null);
  const [setupDone, setSetupDone] = useState<boolean | null>(null);
  useEffect(() => {
    if (APP_MODE !== 'LIVE') return;
    void api<{ setupDone: boolean | null; missing: string[] }>('GET', 'status').then((r) => {
      setSetupDone(r.body.setupDone ?? null);
      if (r.status === 503) setError({ code: 'NOT_CONFIGURED', message: r.body.error?.message ?? `운영 설정 누락: ${(r.body.missing ?? []).join(', ')}` });
    });
  }, []);
  if (!mounted) return null;
  if (APP_MODE !== 'LIVE') return <DemoBuildNotice />;

  const go = (m: Membership) => {
    try {
      window.sessionStorage.setItem(TENANT_KEY, m.slug);
    } catch {
      /* ignore */
    }
    router.push(m.role === 'customer' ? '/live/portal' : '/live/ax');
  };
  async function submit() {
    setPending(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
      const r = await api<{ memberships: Membership[] }>('GET', 'me');
      if (r.status !== 200) throw Object.assign(new Error(r.body.error?.message ?? '계정 정보를 확인할 수 없습니다.'), { code: r.body.error?.code ?? 'ERROR' });
      setMemberships(r.body.memberships);
      if (r.body.memberships.length === 1) go(r.body.memberships[0]);
    } catch (e) {
      setError({ code: (e as { code?: string }).code ?? 'LOGIN', message: e instanceof Error ? e.message : '로그인하지 못했습니다.' });
    } finally {
      setPending(false);
    }
  }
  return (
    <Frame>
      <Card className="p-6">
        <h1 className="text-[1.3rem] font-bold">운영 로그인</h1>
        <p className="mt-1 text-[0.84rem] text-ink-2">회사 관리자에게 초대받은 계정으로 로그인합니다. 역할과 회사는 서버가 확인합니다.</p>
        {!authConfigured() && <div className="mt-3"><Notice tone="danger" title="로그인 설정 누락">NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY 환경변수가 필요합니다(docs/SETUP.md).</Notice></div>}
        <div className="mt-3"><ErrorBox error={error} onDismiss={() => setError(null)} /></div>
        {memberships && memberships.length !== 1 ? (
          memberships.length === 0 ? (
            <Notice tone="warning" title="아직 회사에 등록되지 않은 계정입니다">
              관리자에게 초대를 요청해 주세요. {setupDone === false && <>최초 설치 중이라면 <Link className="text-primary underline" href="/live/setup">최초 설정</Link>을 진행하세요.</>}
            </Notice>
          ) : (
            <div className="mt-2 space-y-2">
              <div className="text-[0.86rem] font-medium">접속할 회사를 선택하세요</div>
              {memberships.map((m) => <Button key={m.slug} variant="secondary" className="w-full justify-between" onClick={() => go(m)}>{m.companyName} · {m.name}</Button>)}
            </div>
          )
        ) : (
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <Field label="이메일" htmlFor="le"><Input id="le" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="비밀번호" htmlFor="lp"><Input id="lp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            <Button type="submit" size="lg" className="w-full" loading={pending} disabled={!email || !password}>로그인</Button>
          </form>
        )}
        {setupDone === false && <p className="mt-4 text-center text-[0.8rem] text-muted">처음 설치하셨나요? <Link href="/live/setup" className="text-primary underline">최초 설정(1회)</Link></p>}
      </Card>
    </Frame>
  );
}

export function LiveSetup() {
  const mounted = useMounted();
  const router = useRouter();
  const [form, setForm] = useState({ setupCode: '', companyName: '', slug: '', type: 'general_mfg', ownerName: '' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [status, setStatus] = useState<{ setupDone: boolean | null; missing: string[] } | null>(null);
  useEffect(() => {
    if (APP_MODE !== 'LIVE') return;
    void api<{ setupDone: boolean | null; missing: string[] }>('GET', 'status').then((r) => setStatus({ setupDone: r.body.setupDone ?? null, missing: r.body.missing ?? [] }));
  }, []);
  const { email, checked } = useSessionEmail();
  if (!mounted) return null;
  if (APP_MODE !== 'LIVE') return <DemoBuildNotice />;
  async function submit() {
    setPending(true);
    setError(null);
    const r = await api<{ slug: string }>('POST', 'setup', form);
    setPending(false);
    if (r.status === 201) {
      try {
        window.sessionStorage.setItem(TENANT_KEY, r.body.slug);
      } catch {
        /* ignore */
      }
      router.push('/live/ax/settings');
    } else setError(r.body.error ?? { code: 'ERROR', message: '설정하지 못했습니다.' });
  }
  return (
    <Frame>
      <Card className="p-6">
        <h1 className="text-[1.3rem] font-bold">최초 설정 (1회)</h1>
        <p className="mt-1 text-[0.84rem] text-ink-2">빈 운영 DB에 회사와 대표(소유자) 계정을 한 번만 만듭니다. 시연 데이터는 넣지 않습니다. 이후 기준정보(원재료·제품·BOM·거래처)는 설정 화면의 가져오기·등록으로 입력합니다.</p>
        {status?.missing.length ? <div className="mt-3"><Notice tone="danger" title="운영 설정 누락">{status.missing.join(', ')}</Notice></div> : null}
        {status?.setupDone ? (
          <div className="mt-3"><Notice tone="info" title="이미 최초 설정이 끝났습니다">관리자에게 초대를 요청하거나 <Link className="text-primary underline" href="/live/login">로그인</Link>하세요.</Notice></div>
        ) : !checked ? (
          <div className="mt-3 text-[0.84rem] text-muted" data-testid="setup-session-checking">로그인 상태 확인 중…</div>
        ) : !email ? (
          <div className="mt-3"><Notice tone="warning" title="먼저 대표 계정으로 로그인해 주세요">Supabase Auth에 만든 대표 계정으로 <Link className="text-primary underline" href="/live/login">로그인</Link>한 뒤 이 화면으로 돌아오세요.</Notice></div>
        ) : (
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <div className="text-[0.8rem] text-muted">로그인 계정: {email} <button type="button" className="ml-1 underline" onClick={() => { void signOut().then((r) => (r.ok ? router.refresh() : window.alert(r.message))); }}>로그아웃</button></div>
            <ErrorBox error={error} onDismiss={() => setError(null)} />
            <Field label="최초 설정 코드(SETUP_CODE)" htmlFor="sc"><Input id="sc" type="password" value={form.setupCode} onChange={(e) => setForm({ ...form, setupCode: e.target.value })} required /></Field>
            <Field label="회사명" htmlFor="cn"><Input id="cn" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} required /></Field>
            <Field label="회사 주소(영문 소문자·숫자·하이픈)" htmlFor="sl"><Input id="sl" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} required /></Field>
            <Field label="기업 유형" htmlFor="ty"><Select id="ty" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="general_mfg">일반 제조기업(TYPE B)</option><option value="materials_rnd">연구개발형 소재 제조기업(TYPE A)</option></Select></Field>
            <Field label="대표자 이름" htmlFor="on"><Input id="on" value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} required /></Field>
            <Button type="submit" size="lg" className="w-full" loading={pending}>회사 만들기</Button>
          </form>
        )}
      </Card>
    </Frame>
  );
}

export function LiveAx({ segments }: { segments: string[] }) {
  const mounted = useMounted();
  if (!mounted) return null;
  if (APP_MODE !== 'LIVE') return <DemoBuildNotice />;
  return (
    <LiveTenantProvider surface="ax" tenant={selectedTenant()}>
      <Suspense fallback={null}>
        <FrameSync />
        <AxShell><AxRouter segments={segments} /></AxShell>
      </Suspense>
    </LiveTenantProvider>
  );
}

export function LivePortal({ segments }: { segments: string[] }) {
  const mounted = useMounted();
  useEffect(() => {
    document.documentElement.dataset.surface = 'portal';
    return () => {
      delete document.documentElement.dataset.surface;
    };
  }, []);
  if (!mounted) return null;
  if (APP_MODE !== 'LIVE') return <DemoBuildNotice />;
  return (
    <LiveTenantProvider surface="portal" tenant={selectedTenant()}>
      <Suspense fallback={null}>
        <FrameSync />
        <PortalShell><PortalRouter segments={segments} /></PortalShell>
      </Suspense>
    </LiveTenantProvider>
  );
}
