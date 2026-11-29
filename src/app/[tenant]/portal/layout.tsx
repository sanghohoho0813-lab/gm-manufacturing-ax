import { PortalRoot } from '@/ui/portal/PortalRoot';

export default async function PortalLayout({ children, params }: { children: React.ReactNode; params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  return <PortalRoot slug={tenant}>{children}</PortalRoot>;
}
