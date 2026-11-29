import { AxRouter } from '@/ui/ax/AxRouter';

export default async function AxPage({ params }: { params: Promise<{ tenant: string; slug?: string[] }> }) {
  const { slug } = await params;
  return <AxRouter segments={slug ?? []} />;
}
