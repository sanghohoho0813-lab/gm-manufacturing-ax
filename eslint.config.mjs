import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

const __dirname = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

export default [
  { ignores: ['.next/**', 'node_modules/**', 'playwright-report/**', 'test-results/**', 'next-env.d.ts'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "Literal[value=/^#(?:DC2626|EF4444|E11D48)$/i]",
          message: 'Hard-coded red accent is banned; use semantic danger token (var(--danger)).',
        },
        // v5.1 §3 — one-sided accent borders on boxes are permanently banned (any side, any colour).
        // Structural lines (tab underline, sidebar separator, table rows) must be marked with an
        // eslint-disable-next-line comment that states why they are structural.
        {
          selector: "Literal[value=/(?:^|\\s|:)border-[lrtbse]-(?:[2-9]|\\[|(?!0\\b|line\\b|transparent\\b)[a-z])/]",
          message: 'One-sided accent border (v5.1 §3): use a uniform 4-side border, icon or status label instead.',
        },
        {
          selector: "TemplateElement[value.raw=/(?:^|\\s|:)border-[lrtbse]-(?:[2-9]|\\[|(?!0\\b|line\\b|transparent\\b)[a-z])/]",
          message: 'One-sided accent border (v5.1 §3): use a uniform 4-side border, icon or status label instead.',
        },
        {
          selector: "Literal[value=/(?:before|after):(?:w|h)-(?:px|0\\.5|1|1\\.5|2)(?:\\s|$)/]",
          message: 'Pseudo-element accent strip (v5.1 §3) is banned.',
        },
        // an absolutely positioned thin strip on one edge is the same accent bar as a one-sided border
        {
          selector: "Literal[value=/^(?=.*(?:^|\\s)absolute(?:\\s|$))(?=.*(?:^|\\s)(?:left|right)-0(?:\\s|$))(?=.*(?:^|\\s)w-(?:px|0\\.5|1|1\\.5)(?:\\s|$))/]",
          message: 'Edge accent strip (absolute + left/right-0 + thin width) is banned (v5.1 §3).',
        },
        {
          selector: "Literal[value=/^(?=.*(?:^|\\s)absolute(?:\\s|$))(?=.*(?:^|\\s)(?:top|bottom)-0(?:\\s|$))(?=.*(?:^|\\s)h-(?:px|0\\.5|1|1\\.5)(?:\\s|$))/]",
          message: 'Edge accent strip (absolute + top/bottom-0 + thin height) is banned (v5.1 §3).',
        },
        {
          selector: "Property[key.name=/^border(?:Left|Right|Top|Bottom)(?:Width|Color)?$/]",
          message: 'Inline one-sided border style (v5.1 §3) is banned.',
        },
      ],
    },
  },
  // B-13: dependencies point inward — calculation rules (domain) and the command layer (application) never import
  // screens, routes, the server, DB adapters or demo seeds, and stay framework-free (shared by DEMO and LIVE)
  {
    files: ['src/domain/**/*.ts', 'src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/ui/*', '@/app/*', '@/server/*', '@/infrastructure/*', '@/seed/*', '**/ui/**', '**/app/**', '**/server/**', '**/infrastructure/**', '**/seed/**'], message: 'B-13: domain/application must not depend on UI, routes, server, DB adapters or demo seeds.' },
            { group: ['react', 'react-dom', 'react/*', 'next', 'next/*'], message: 'B-13: domain/application are framework-free.' },
          ],
        },
      ],
    },
  },
];
