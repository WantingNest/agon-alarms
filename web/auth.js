/* Agōn account: Clerk sign-in that remembers you, plus a username and profile picture.

   - Clerk keeps the session on this device, so after one sign-in the app opens straight in.
   - The account (name, photo, email) is also cached locally, so a remembered user still gets in offline.
   - Without a Clerk key (or with no network on a first visit) the app works as a local, device-only profile. */
import { CLERK_PUBLISHABLE_KEY } from './auth-config.js';

const LS = 'ic.account';
const listeners = new Set();
let clerk = null;

export const account = {
  get() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } },
  set(patch) {
    const next = { ...account.get(), ...patch };
    try { localStorage.setItem(LS, JSON.stringify(next)); } catch { /* storage full: keep in memory */ }
    listeners.forEach(f => f(next));
    return next;
  },
  clear() { const keep = account.get(); try { localStorage.setItem(LS, JSON.stringify({ username: keep.username, photo: keep.photo })); } catch { /* ignore */ } listeners.forEach(f => f(account.get())); },
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
};

export const authEnabled = () => !!CLERK_PUBLISHABLE_KEY;
export const clerkInstance = () => clerk;

/** The Clerk Frontend API host is encoded in the publishable key. */
function frontendApi(pk) {
  try { return atob(pk.split('_')[2]).replace(/\$$/, ''); } catch { return null; }
}

/** Load clerk-js from the app's own Clerk Frontend API. Resolves null when offline / blocked / no key. */
export function loadClerk(timeoutMs = 9000) {
  if (clerk) return Promise.resolve(clerk);
  const host = frontendApi(CLERK_PUBLISHABLE_KEY);
  if (!host || !navigator.onLine) return Promise.resolve(null);
  return new Promise(resolve => {
    const done = v => { clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => done(null), timeoutMs);
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.setAttribute('data-clerk-publishable-key', CLERK_PUBLISHABLE_KEY);
    s.src = `https://${host}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
    s.onerror = () => done(null);
    // Clerk Core 3: the sign-in / sign-up screens ship as a separate script
    const ui = document.createElement('script');
    ui.async = true; ui.crossOrigin = 'anonymous';
    ui.src = `https://${host}/npm/@clerk/ui@1/dist/ui.browser.js`;
    const uiReady = new Promise(r => { ui.onload = r; ui.onerror = r; });
    document.head.appendChild(ui);
    s.onload = async () => {
      await uiReady;
      try {
        await window.Clerk.load(window.__internal_ClerkUICtor ? { ui: { ClerkUI: window.__internal_ClerkUICtor } } : undefined);
        clerk = window.Clerk;
        clerk.addListener(({ user }) => { if (user) syncFromClerk(user); });
        done(clerk);
      } catch { done(null); }
    };
    document.head.appendChild(s);
  });
}

/** Copy name / email / photo from the signed-in Clerk user into the local cache. */
export function syncFromClerk(user) {
  const cur = account.get();
  const meta = user.unsafeMetadata || {};
  account.set({
    id: user.id,
    email: user.primaryEmailAddress ? user.primaryEmailAddress.emailAddress : cur.email,
    username: user.username || meta.displayName || cur.username || user.firstName || '',
    photoUrl: user.hasImage ? user.imageUrl : null,
    signedIn: true,
  });
}

/** Save a username: locally always, and to the Clerk account when signed in. */
export async function saveUsername(name) {
  const clean = name.trim().slice(0, 32);
  account.set({ username: clean });
  if (!clerk || !clerk.user) return { ok: true, synced: false };
  try {
    // Clerk usernames: 4–64 chars, letters / numbers / _ / - (when usernames are switched on in Clerk)
    if (/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) await clerk.user.update({ username: clean });
    else throw new Error('display');
    return { ok: true, synced: true };
  } catch {
    // usernames off in Clerk, taken, or contains spaces: keep it as the display name on the account
    try { await clerk.user.update({ unsafeMetadata: { ...(clerk.user.unsafeMetadata || {}), displayName: clean } }); return { ok: true, synced: true }; }
    catch { return { ok: true, synced: false }; }
  }
}

/** Resize a picked image to a small square JPEG (data URL + Blob). */
export function squareImage(file, size = 320) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const s = Math.min(img.width, img.height), ctx = c.getContext('2d');
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      c.toBlob(blob => resolve({ dataUrl: c.toDataURL('image/jpeg', 0.85), blob }), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not an image')); };
    img.src = url;
  });
}

/** Save a profile picture: locally always, and to the Clerk account when signed in. */
export async function savePhoto(file) {
  const { dataUrl, blob } = await squareImage(file);
  account.set({ photo: dataUrl });
  if (clerk && clerk.user) {
    try { await clerk.user.setProfileImage({ file: new File([blob], 'avatar.jpg', { type: 'image/jpeg' }) }); await clerk.user.reload(); syncFromClerk(clerk.user); return { synced: true }; }
    catch { return { synced: false }; }
  }
  return { synced: false };
}

export async function removePhoto() {
  account.set({ photo: null, photoUrl: null });
  if (clerk && clerk.user) { try { await clerk.user.setProfileImage({ file: null }); } catch { /* keep local removal */ } }
}

export async function signOut() {
  if (clerk) { try { await clerk.signOut(); } catch { /* offline: still forget locally */ } }
  account.clear();
}

/** Mount Clerk's sign-in or sign-up form into an element. */
export function mountAuthForm(el, mode) {
  if (!clerk) return;
  try { clerk.unmountSignIn(el); } catch { /* not mounted */ }
  try { clerk.unmountSignUp(el); } catch { /* not mounted */ }
  const opts = {
    routing: 'virtual', fallbackRedirectUrl: location.href, signInFallbackRedirectUrl: location.href, signUpFallbackRedirectUrl: location.href,
    appearance: {
      variables: { colorPrimary: '#FF7A1A', colorText: '#E8ECF2', colorBackground: '#12141D', colorInputBackground: '#181B26', colorInputText: '#E8ECF2', colorTextSecondary: '#8A93A6', borderRadius: '12px', fontFamily: 'system-ui, -apple-system, "Segoe UI", Inter, Roboto, sans-serif' },
      elements: { rootBox: { width: '100%' }, cardBox: { width: '100%', boxShadow: 'none' }, card: { boxShadow: 'none', border: '1px solid rgba(255,255,255,.08)' }, formButtonPrimary: { color: '#1A0A00', fontWeight: 700 } },
    },
  };
  if (mode === 'up') clerk.mountSignUp(el, opts); else clerk.mountSignIn(el, opts);
}

/** Initials for a name (fallback avatar). */
export const initials = name => (name || '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
