'use client';

import {
  Atom,
  Boxes,
  Building2,
  Calculator,
  Factory,
  FileBadge,
  FileText,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  MessageSquare,
  Package,
  Presentation,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  TestTube,
  Truck,
  type LucideIcon,
} from 'lucide-react';

export const ICONS: Record<string, LucideIcon> = {
  Atom,
  Boxes,
  Building2,
  Calculator,
  Factory,
  FileBadge,
  FileText,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  MessageSquare,
  Package,
  Presentation,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  TestTube,
  Truck,
};

export function Icon({ name, className }: { name: string; className?: string }) {
  const C = ICONS[name] ?? LayoutDashboard;
  return <C className={className} aria-hidden />;
}

/** Group hues (fixed, intentionally not theme-tinted): ops blue, growth amber, AX teal-green, admin slate. */
export const GROUP_STYLE: Record<string, { tile: string; icon: string; bar: string }> = {
  ops: { tile: 'bg-g-ops/15', icon: 'text-g-ops', bar: 'bg-g-ops' },
  growth: { tile: 'bg-g-growth/15', icon: 'text-g-growth', bar: 'bg-g-growth' },
  ax: { tile: 'bg-g-ax/15', icon: 'text-g-ax', bar: 'bg-g-ax' },
  admin: { tile: 'bg-g-admin/15', icon: 'text-g-admin', bar: 'bg-g-admin' },
};
