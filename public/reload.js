// Reloads the page by itself when a new version of the game is live.
export function watchVersion({ safe, before }) {
  let mine;
  let stale = false;
  async function check() {
    if (document.hidden) return;
    try {
      if (!stale) {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const { version } = await res.json();
        mine ??= version;
        stale = version !== mine;
      }
      if (stale && safe()) { before(); location.reload(); }
    } catch { /* offline: try again next time */ }
  }
  check();
  setInterval(check, 20_000);
  document.addEventListener('visibilitychange', check);
}
