import { LiveAx } from '@/ui/live/LiveScreens';

export const metadata = { robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await params;
  return <LiveAx segments={slug ?? []} />;
}
