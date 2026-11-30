/**
 * Short random ids. crypto.randomUUID only exists in secure contexts, and a tablet
 * hitting the dev server over LAN (http://192.168…) is NOT secure, so fall back
 * to getRandomValues / Math.random.
 */
export function newId(prefix = ''): string {
  const bytes = new Uint8Array(9);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let s = '';
  for (const b of bytes) s += b.toString(36).padStart(2, '0');
  return prefix ? `${prefix}_${s}` : s;
}
