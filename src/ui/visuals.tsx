/**
 * Original vector illustrations for the demo (no stock photos, no third-party artwork).
 * They are labelled "시연용 일러스트" wherever they stand in for real factory photography.
 */

import { cx } from './components/ui';
import Image from 'next/image';
import { productImage } from '@/config/assets';

export function CartridgeArt({ color = '#E9EDF2', cap = 'rgb(var(--primary))', label = 'GM', className, title = '실란트 카트리지 일러스트' }: { color?: string; cap?: string; label?: string; className?: string; title?: string }) {
  const id = `cg-${label.replace(/[^a-z0-9]/gi, '')}-${color.replace('#', '')}`;
  return (
    <svg viewBox="0 0 120 220" className={className} role="img" aria-label={title}>
      <defs>
        <linearGradient id={`${id}-body`} x1="0" x2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".9" />
          <stop offset=".35" stopColor={color} />
          <stop offset="1" stopColor="#9aa3ad" />
        </linearGradient>
        <linearGradient id={`${id}-cap`} x1="0" x2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".35" />
          <stop offset="1" stopColor="#000000" stopOpacity=".25" />
        </linearGradient>
      </defs>
      <path d="M52 6 L68 6 L64 46 L56 46 Z" fill={cap} />
      <path d="M52 6 L68 6 L64 46 L56 46 Z" fill={`url(#${id}-cap)`} />
      <rect x="40" y="44" width="40" height="14" rx="4" fill={cap} />
      <rect x="22" y="56" width="76" height="150" rx="10" fill={`url(#${id}-body)`} stroke="#7d8792" strokeOpacity=".35" />
      <rect x="22" y="96" width="76" height="62" fill="rgb(var(--shell))" opacity=".92" />
      <text x="60" y="125" textAnchor="middle" fontSize="18" fontWeight="800" fill="rgb(var(--wordmark))" fontFamily="sans-serif">{label}</text>
      <rect x="34" y="136" width="52" height="4" rx="2" fill="#ffffff" opacity=".55" />
      <rect x="34" y="145" width="34" height="3" rx="1.5" fill="#ffffff" opacity=".35" />
      <rect x="18" y="198" width="84" height="14" rx="5" fill="#5f6873" />
      <rect x="30" y="62" width="8" height="132" rx="4" fill="#fff" opacity=".35" />
    </svg>
  );
}

export function PailArt({ className, label = 'GM' }: { className?: string; label?: string }) {
  return (
    <svg viewBox="0 0 160 170" className={className} role="img" aria-label="20kg 페일 용기 일러스트">
      <defs>
        <linearGradient id="pail" x1="0" x2="1">
          <stop offset="0" stopColor="#f6f8fa" />
          <stop offset=".6" stopColor="#d9dee4" />
          <stop offset="1" stopColor="#9da6b0" />
        </linearGradient>
      </defs>
      <path d="M30 30 Q80 0 130 30" fill="none" stroke="#6b7480" strokeWidth="4" />
      <path d="M22 36 L138 36 L128 160 L32 160 Z" fill="url(#pail)" stroke="#7d8792" strokeOpacity=".4" />
      <rect x="18" y="30" width="124" height="12" rx="4" fill="rgb(var(--primary))" />
      <rect x="40" y="70" width="80" height="50" rx="6" fill="rgb(var(--shell))" />
      <text x="80" y="101" textAnchor="middle" fontSize="16" fontWeight="800" fill="rgb(var(--wordmark))" fontFamily="sans-serif">{label}</text>
    </svg>
  );
}

export function LabArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 240" className={className} role="img" aria-label="소재 연구개발 일러스트(시연용)">
      <defs>
        <linearGradient id="lab-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="rgb(var(--shell))" />
          <stop offset="1" stopColor="rgb(var(--primary))" />
        </linearGradient>
        <linearGradient id="liquid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgb(var(--highlight))" stopOpacity=".95" />
          <stop offset="1" stopColor="rgb(var(--accent))" />
        </linearGradient>
      </defs>
      <rect width="360" height="240" rx="24" fill="url(#lab-bg)" />
      {[...Array(9)].map((_, i) => (
        <circle key={i} cx={40 + (i % 3) * 34} cy={44 + Math.floor(i / 3) * 34} r={i % 2 ? 7 : 10} fill="#fff" opacity={0.12 + (i % 3) * 0.05} />
      ))}
      <g stroke="#fff" strokeOpacity=".35" strokeWidth="2">
        <line x1="40" y1="44" x2="74" y2="78" />
        <line x1="74" y1="78" x2="108" y2="44" />
        <line x1="74" y1="78" x2="74" y2="112" />
        <line x1="40" y1="112" x2="74" y2="112" />
      </g>
      <path d="M210 40 h40 v60 l42 86 a14 14 0 0 1 -12 20 h-100 a14 14 0 0 1 -12 -20 l42 -86 z" fill="#fff" fillOpacity=".14" stroke="#fff" strokeOpacity=".6" strokeWidth="3" />
      <path d="M188 150 h104 l14 30 a12 12 0 0 1 -10 18 h-112 a12 12 0 0 1 -10 -18 z" fill="url(#liquid)" />
      <circle cx="226" cy="168" r="5" fill="#fff" opacity=".7" />
      <circle cx="252" cy="180" r="3.5" fill="#fff" opacity=".6" />
      <rect x="204" y="32" width="52" height="10" rx="5" fill="#fff" opacity=".7" />
      <g transform="translate(40 150)">
        <rect width="120" height="56" rx="12" fill="#fff" fillOpacity=".95" />
        <text x="14" y="22" fontSize="11" fill="rgb(var(--ink-2))" fontFamily="sans-serif">열전도율 목표</text>
        <text x="14" y="44" fontSize="18" fontWeight="800" fill="rgb(var(--ink))" fontFamily="sans-serif">≥ 2.0 W/m·K</text>
      </g>
    </svg>
  );
}

export function FactoryLineArt({ className, steps = ['입고', '계량', '배합', '충진', '검사', '포장', '출하'] }: { className?: string; steps?: string[] }) {
  const w = 680;
  const gap = w / steps.length;
  return (
    <svg viewBox={`0 0 ${w} 150`} className={className} role="img" aria-label={`제조 공정 흐름: ${steps.join(' → ')}`}>
      <rect x="0" y="96" width={w} height="10" rx="5" fill="rgb(var(--line))" />
      {steps.map((s, i) => {
        const x = gap * i + gap / 2;
        return (
          <g key={s}>
            <rect x={x - 34} y={30} width="68" height="58" rx="14" fill={i === 2 || i === 4 ? 'rgb(var(--primary))' : 'rgb(var(--raised))'} stroke="rgb(var(--line))" />
            <circle cx={x} cy={59} r="12" fill={i === 2 || i === 4 ? '#fff' : 'rgb(var(--soft))'} opacity={i === 2 || i === 4 ? 0.25 : 1} />
            <text x={x} y={128} textAnchor="middle" fontSize="14" fontWeight="700" fill="rgb(var(--ink))" fontFamily="sans-serif">{s}</text>
            {i < steps.length - 1 && <path d={`M${x + 38} 59 L${x + gap - 40} 59`} stroke="rgb(var(--muted))" strokeWidth="2" strokeDasharray="4 4" />}
            <rect x={x - 6} y={92} width="12" height="18" rx="3" fill="rgb(var(--accent))" opacity=".85" />
          </g>
        );
      })}
    </svg>
  );
}

export function HeroBackdrop({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 800 400" preserveAspectRatio="xMidYMid slice" className={cx('absolute inset-0 h-full w-full', className)} aria-hidden>
      <defs>
        <radialGradient id="hb1" cx="80%" cy="10%" r="70%">
          <stop offset="0" stopColor="rgb(var(--primary))" stopOpacity=".55" />
          <stop offset="1" stopColor="rgb(var(--shell))" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="hb2" cx="10%" cy="100%" r="60%">
          <stop offset="0" stopColor="rgb(var(--accent))" stopOpacity=".35" />
          <stop offset="1" stopColor="rgb(var(--shell))" stopOpacity="0" />
        </radialGradient>
        <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
          <path d="M32 0H0V32" fill="none" stroke="#fff" strokeOpacity=".05" />
        </pattern>
      </defs>
      <rect width="800" height="400" fill="rgb(var(--shell))" />
      <rect width="800" height="400" fill="url(#grid)" />
      <rect width="800" height="400" fill="url(#hb1)" />
      <rect width="800" height="400" fill="url(#hb2)" />
    </svg>
  );
}

export function ProductVisual({ code, packageLabel, color, className }: { code: string; packageLabel: string; color?: string; className?: string }) {
  const photo = productImage(code);
  if (photo) {
    return (
      <div className={cx('relative overflow-hidden rounded-2xl bg-[#fefefe]', className)}>
        <Image src={photo} alt={`${code} ${packageLabel} 제품 이미지(시안)`} fill unoptimized sizes="(max-width: 768px) 50vw, 33vw" className="object-contain p-2" />
        <span className="absolute bottom-2 right-2 rounded-md bg-white/85 px-1.5 py-0.5 text-[0.62rem] text-muted">시안 이미지</span>
      </div>
    );
  }
  const tint = color?.includes('흑') ? '#3a3f46' : color?.includes('회') ? '#a8afb7' : color?.includes('투명') ? '#eef3f7' : color?.includes('베이지') ? '#e7dcc8' : '#f1f3f5';
  return (
    <div className={cx('relative flex items-center justify-center overflow-hidden rounded-2xl bg-[radial-gradient(circle_at_30%_20%,#ffffff_0%,rgb(var(--soft))_70%)]', className)}>
      {packageLabel.includes('페일') ? <PailArt className="h-[78%] w-auto" label={code.split('-')[0]} /> : <CartridgeArt className="h-[82%] w-auto" color={tint} label={code.split('-')[0]} />}
      <span className="absolute bottom-2 right-2 rounded-md bg-raised/80 px-1.5 py-0.5 text-[0.62rem] text-muted">시연용 일러스트</span>
    </div>
  );
}
