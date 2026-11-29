import { PortalRouter } from '@/ui/portal/PortalRouter';

export default async function PortalPage({ params }: { params: Promise<{ tenant: string; slug?: string[] }> }) {
  const { slug } = await params;
  return <PortalRouter segments={slug ?? []} />;
}
