import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main" className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="text-[0.85rem] font-bold text-primary">404</div>
      <h1 className="text-[1.5rem] font-bold">요청한 화면을 찾을 수 없습니다</h1>
      <p className="text-ink-2">주소가 바뀌었거나 이 기업 유형에서 제공하지 않는 기능입니다.</p>
      <Link href="/" className="mt-2 rounded-xl bg-primary px-4 py-2.5 text-on-primary">기업 유형 선택으로 돌아가기</Link>
    </main>
  );
}
