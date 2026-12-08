// App updates from GitHub releases (Android app only). Checks at start, every few hours and
// when the app comes back to the front; with automatic updates on, a newer build downloads
// and installs by itself, but never in the middle of a drive: it waits for the trip to end.
import { Capacitor, registerPlugin } from '@capacitor/core';

export const UPDATES_SUPPORTED = Capacitor.isNativePlatform();
const Updater = UPDATES_SUPPORTED ? registerPlugin('AppUpdater') : null;

const FIRST_CHECK = 15e3;            // after start, once the map is up
const CHECK_EVERY = 4 * 3600e3;
const RECHECK_ON_RESUME = 30 * 60e3;
const WAIT_POLL = 20e3;              // how often to look whether the drive has ended

/**
 * opts: {
 *   busy() → true while a drive is under way (no install then),
 *   auto() → whether to install without asking,
 *   toast(msg, ms), onState(state) → for the Settings row
 * }
 * Returns { check(manual) }.
 */
export function startUpdater(opts) {
  const state = { current: null, latest: null, status: 'idle', pct: 0, msg: '' };
  if (!Updater) return { check: async () => state, state };

  let lastCheck = 0, pending = null, waitTimer = null, toldWaiting = false, installing = false;
  const set = (patch) => { Object.assign(state, patch); opts.onState?.(state); };

  Updater.info().then((i) => set({ current: i.versionCode })).catch(() => {});
  Updater.addListener('progress', (p) => {
    if (p.total > 0) set({ status: 'downloading', pct: Math.round((p.done / p.total) * 100) });
  });
  Updater.addListener('failed', (e) => {
    installing = false;
    set({ status: 'error', msg: e.message });
    opts.toast(`Update didn't install: ${e.message}`, 5000);
  });

  async function install(rel) {
    if (installing) return;
    installing = true;
    pending = null;
    set({ status: 'downloading', pct: 0 });
    opts.toast(`Updating to build ${rel.latest}…`, 3000);
    try {
      await Updater.install({ url: rel.url });
      // Android now installs it; the app restarts on the new version (the first update
      // asks for a tap on Android's own "Update" screen).
      set({ status: 'installing' });
    } catch (e) {
      installing = false;
      if (e?.code === 'PERMISSION') {
        pending = rel;
        set({ status: 'permission', msg: 'Allow app installs, then come back' });
        opts.toast('Turn on "Allow from this source" so Vibe Navigation can update itself', 6000);
      } else {
        set({ status: 'error', msg: e?.message || String(e) });
        opts.toast(`Update failed: ${e?.message || e}`, 5000);
      }
    }
  }

  // Install as soon as no drive is under way.
  function installWhenFree(rel) {
    pending = rel;
    clearTimeout(waitTimer);
    if (!opts.busy()) { install(rel); return; }
    set({ status: 'waiting' });
    if (!toldWaiting) { toldWaiting = true; opts.toast(`Update ready (build ${rel.latest}). It installs after this drive.`, 4000); }
    waitTimer = setTimeout(() => installWhenFree(rel), WAIT_POLL);
  }

  async function check(manual = false) {
    if (installing) return state;
    lastCheck = Date.now();
    set({ status: 'checking' });
    try {
      const r = await Updater.check();
      set({ current: r.current, latest: r.latest });
      if (!r.available) {
        set({ status: 'current' });
        if (manual) opts.toast(`You're on the latest version (build ${r.current})`);
        return state;
      }
      set({ status: 'available' });
      if (manual || opts.auto()) installWhenFree(r);
      else opts.toast(`Update available: build ${r.latest}. Settings → Check for updates to install.`, 4000);
    } catch (e) {
      set({ status: 'error', msg: e?.message || String(e) });
      if (manual) opts.toast(`Couldn't check for updates: ${e?.message || e}`, 4000);
    }
    return state;
  }

  setTimeout(() => check(), FIRST_CHECK);
  setInterval(() => check(), CHECK_EVERY);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.status === 'permission' && pending) install(pending);           // back from the Settings switch
    else if (Date.now() - lastCheck > RECHECK_ON_RESUME) check();
  });
  return { check, state };
}

/** Short text for the Settings row. */
export function describeUpdate(s) {
  const v = s.current ? `build ${s.current}` : '';
  switch (s.status) {
    case 'checking': return `${v} · checking…`;
    case 'current': return `${v} · up to date`;
    case 'available': return `${v} · build ${s.latest} available`;
    case 'waiting': return `${v} · build ${s.latest} installs after this drive`;
    case 'downloading': return `${v} · downloading build ${s.latest ?? ''} ${s.pct}%`;
    case 'installing': return `${v} · installing build ${s.latest}…`;
    case 'permission': return `${v} · needs permission to install`;
    case 'error': return `${v} · ${s.msg}`;
    default: return v;
  }
}
