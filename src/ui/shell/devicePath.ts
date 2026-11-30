/** A same-origin app path or null: resolves "\\evil", tabs/newlines, "//host" etc. with the URL parser. */
export function safeAppPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 2048) return null;
  try {
    const u = new URL(raw, window.location.origin);
    if (u.origin !== window.location.origin) return null;
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}
