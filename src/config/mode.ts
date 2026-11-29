/**
 * Build mode. DEMO (default) = self-contained sales sample with browser demo storage.
 * LIVE = authenticated server API + Postgres only; demo routes, seeds and resets are disabled.
 */
export const APP_MODE: 'DEMO' | 'LIVE' = process.env.NEXT_PUBLIC_APP_MODE === 'LIVE' ? 'LIVE' : 'DEMO';
