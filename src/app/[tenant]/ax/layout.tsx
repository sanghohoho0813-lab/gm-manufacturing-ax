import { AxRoot } from '@/ui/ax/AxRoot';

export default async function AxLayout({ children, params }: { children: React.ReactNode; params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  return <AxRoot slug={tenant}>{children}</AxRoot>;
}
