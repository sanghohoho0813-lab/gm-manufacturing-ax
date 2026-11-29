import { notFound } from 'next/navigation';
import { TENANT_SLUGS } from '@/config/tenants';

export function generateStaticParams() {
  return TENANT_SLUGS.map((tenant) => ({ tenant }));
}

export default async function TenantLayout({ children, params }: { children: React.ReactNode; params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  if (!TENANT_SLUGS.includes(tenant)) notFound();
  return children;
}
