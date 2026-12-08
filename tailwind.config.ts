import type { Config } from 'tailwindcss';

const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        shell: v('shell'),
        'on-shell': v('on-shell'),
        'on-shell-muted': v('on-shell-muted'),
        primary: v('primary'),
        'on-primary': v('on-primary'),
        secondary: v('secondary'),
        accent: v('accent'),
        highlight: v('highlight'),
        soft: v('soft'),
        wordmark: v('wordmark'),
        canvas: v('canvas'),
        surface: v('surface'),
        raised: v('raised'),
        ink: v('ink'),
        'ink-2': v('ink-2'),
        muted: v('muted'),
        line: v('line'),
        success: v('success'),
        warning: v('warning'),
        danger: v('danger'),
        info: v('info'),
        ai: v('ai'),
        'ai-2': v('ai-2'),
        g: {
          ops: v('g-ops'),
          growth: v('g-growth'),
          ax: v('g-ax'),
          admin: v('g-admin'),
        },
      },
      fontFamily: {
        // single canonical family; the OS fonts after it are failure fallbacks only
        sans: ['"Noto Sans KR"', '"Noto Sans CJK KR"', '"Apple SD Gothic Neo"', '"Malgun Gothic"', 'sans-serif'],
      },
      borderRadius: {
        xl: '14px',
        '2xl': '18px',
        '3xl': '24px',
      },
      boxShadow: {
        card: '0 1px 2px rgb(16 24 40 / 0.04), 0 1px 3px rgb(16 24 40 / 0.06)',
        lift: '0 8px 24px -8px rgb(16 24 40 / 0.18), 0 2px 6px rgb(16 24 40 / 0.06)',
        frame: '0 30px 60px -20px rgb(16 24 40 / 0.35)',
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
      keyframes: {
        'fade-up': { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
        'sheet-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        'drawer-in': { from: { transform: 'translateX(100%)' }, to: { transform: 'none' } },
        'drawer-left': { from: { transform: 'translateX(-100%)' }, to: { transform: 'none' } },
        'scale-in': { from: { opacity: '0', transform: 'scale(.97)' }, to: { opacity: '1', transform: 'none' } },
        grow: { from: { transform: 'scaleY(0)' }, to: { transform: 'scaleY(1)' } },
        growx: { from: { transform: 'scaleX(0)' }, to: { transform: 'scaleX(1)' } },
      },
      animation: {
        'fade-up': 'fade-up 260ms cubic-bezier(0.2,0.8,0.2,1) backwards',
        'sheet-up': 'sheet-up 220ms cubic-bezier(0.2,0.8,0.2,1) both',
        'drawer-in': 'drawer-in 220ms cubic-bezier(0.2,0.8,0.2,1) both',
        'drawer-left': 'drawer-left 220ms cubic-bezier(0.2,0.8,0.2,1) both',
        'scale-in': 'scale-in 200ms cubic-bezier(0.2,0.8,0.2,1) both',
        grow: 'grow 700ms cubic-bezier(0.2,0.8,0.2,1) both',
        growx: 'growx 700ms cubic-bezier(0.2,0.8,0.2,1) both',
      },
    },
  },
  plugins: [],
};

export default config;
