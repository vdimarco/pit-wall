// In the first seconds of a release a page can get new code with old styles, or the other way round.
// Then it loads again, a few times at most.
export function sameRelease(wanted) {
  const found = getComputedStyle(document.documentElement).getPropertyValue('--screens').trim();
  try {
    const tries = Number(sessionStorage.getItem('pw-mixed')) || 0;
    if (found === wanted || tries >= 5) { sessionStorage.removeItem('pw-mixed'); return true; }
    sessionStorage.setItem('pw-mixed', tries + 1);
  } catch { return true; }
  setTimeout(() => location.reload(), 3000);
  return false;
}

// Reloads the page by itself when a new version of the game is live: at once when nothing is open,
// and after a minute whatever is open. Only `must` (work that would be lost) can hold it longer.
export const GRACE = 55_000; // checks come every 20 s, so the third one after the news
export function watchVersion({ safe, must, notice, before }) {
  let mine;
  let stale = 0;
  let told = false;
  async function check() {
    if (document.hidden) return;
    try {
      if (!stale) {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const { version } = await res.json();
        mine ??= version;
        if (version !== mine) stale = Date.now();
      }
      if (!stale || must()) return;
      if (safe() || Date.now() - stale >= GRACE) {
        try { before(); } catch { /* storage blocked: reload anyway */ }
        location.reload();
      } else if (!told) { told = true; notice(); }
    } catch { /* offline: try again next time */ }
  }
  check();
  setInterval(check, 20_000);
  document.addEventListener('visibilitychange', check);
}
