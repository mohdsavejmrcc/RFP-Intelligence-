/**
 * Fix common mojibake (UTF-8 bytes misread as Latin-1/Windows-1252)
 * and tidy titles/filenames for UI display.
 */
export function cleanDisplayText(input?: string | null, fallback = ''): string {
  let s = String(input ?? '');
  if (!s) return fallback;

  if (/[âðÃÄÅÂï]/.test(s)) {
    try {
      const bytes = Uint8Array.from(Array.from(s, (ch) => ch.charCodeAt(0) & 0xff));
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      if (decoded && !decoded.includes('\uFFFD') && decoded.trim()) {
        s = decoded;
      }
    } catch {
      // keep original
    }
  }

  s = s
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2013\u2014]/g, '—')
    .replace(/â€“|â€”|â€"|â€\x9d/g, '—')
    .replace(/â€™|â€˜/g, "'")
    .replace(/â€œ|â€\x9d|â€\x9c/g, '"')
    .replace(/[\uFFFD\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Drop leading decorative junk left after bad decoding
  s = s.replace(/^[|\-–—•·\s]+/, '').trim();

  return s || fallback;
}

export function cleanRfpTitle(input?: string | null): string {
  return cleanDisplayText(input, 'Untitled RFP').slice(0, 180);
}

export function cleanFileName(input?: string | null): string {
  return cleanDisplayText(input, '').slice(0, 160);
}
