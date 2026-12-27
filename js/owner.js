// Hints belong to one person. The site only stores a fingerprint of the
// private key, so the key itself never appears in this repo.
import { OWNER_HASH } from './owner-hash.js';

const SLOT = 'chess:owner';

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkOwner() {
  const fromLink = location.hash.match(/^#key=([\w-]+)$/);
  if (fromLink) {
    // Take the key out of the address bar straight away so it is never copied by accident.
    history.replaceState(null, '', location.pathname + location.search);
    if ((await sha256(fromLink[1])) === OWNER_HASH) {
      localStorage.setItem(SLOT, fromLink[1]);
      return true;
    }
  }
  const saved = localStorage.getItem(SLOT);
  return Boolean(saved) && (await sha256(saved)) === OWNER_HASH;
}
