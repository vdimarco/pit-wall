// The long run screen: lap times and tyre wear, lap by lap.
const f1 = (n) => Math.round(n * 10) / 10;

function chart(runs, key, tyres, { lo, hi, ticks, label, mark = '' }) {
  const n = runs[0][key].length;
  const x = (i) => f1(30 + (i / (n - 1)) * 282);
  const y = (v) => f1(110 - ((v - lo) / (hi - lo)) * 100);
  // your own tyre is drawn last, on top
  const lines = [...runs].reverse().map((r) => {
    const mine = r === runs[0];
    const color = tyres[r.compound].color;
    const dots = mine ? r[key].map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="2" fill="${color}"/>`).join('') : '';
    return `<polyline points="${r[key].map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${mine ? 2.2 : 1.2}" ${mine ? '' : 'stroke-dasharray="4 3" opacity=".75"'}/>${dots}`;
  }).join('');
  const laps = Array.from({ length: n }, (_, i) => i).filter((i) => i === 0 || (i + 1) % (n > 10 ? 5 : 2) === 0);
  return `<svg viewBox="0 0 320 126" role="img" aria-label="${label}">
    ${ticks.map((v) => `<line x1="30" x2="312" y1="${y(v)}" y2="${y(v)}" stroke="#2a2f3c"/><text x="26" y="${y(v) + 2.5}" text-anchor="end" font-size="8" fill="#9aa3b5">${f1(v)}</text>`).join('')}
    ${mark && `<line x1="30" x2="312" y1="${y(mark)}" y2="${y(mark)}" stroke="#ff5d6c" stroke-dasharray="2 3"/>`}
    ${lines}${laps.map((i) => `<text x="${x(i)}" y="123" text-anchor="middle" font-size="8" fill="#9aa3b5">${i + 1}</text>`).join('')}</svg>`;
}

export function longRun(result, tyres, fmt) {
  const runs = result.tyres;
  const [mine] = runs;
  const all = runs.flatMap((r) => r.laps);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = Math.max(0.2, (hi - lo) * 0.08);
  const n = mine.laps.length;
  return `<div class="card"><h2>Lap times, seconds</h2>
    ${chart(runs, 'laps', tyres, { lo: lo - pad, hi: hi + pad, ticks: [lo, (lo + hi) / 2, hi], label: 'Lap time on each lap, by tyre' })}
    <h2>Tyre wear, %</h2>
    ${chart(runs, 'wear', tyres, { lo: 0, hi: 100, ticks: [0, 50, 100], mark: 65, label: 'Tyre wear after each lap, by tyre' })}
    <p class="small muted">Solid: your tyre. Dashed: the others. Past the red line the grip falls away fast.</p>
    <table class="num"><thead><tr><th>Tyre</th><th>${n} laps</th><th>Worn</th><th>Grip goes</th></tr></thead><tbody>${runs.map((r) =>
    `<tr><td><span class="dot" style="background:${tyres[r.compound].color}"></span>${tyres[r.compound].name}</td><td>${fmt('race', r.total)}</td><td>${r.wear.at(-1)}%</td><td>${r.cliff ? `lap ${r.cliff}` : 'not yet'}</td></tr>`).join('')}</tbody></table>
    <details><summary class="small muted">Every lap on your tyre</summary><table class="num"><thead><tr><th>Lap</th><th>Time</th><th>Worn</th><th>Lost to wear</th><th>Fuel</th></tr></thead><tbody>${mine.laps.map((t, i) =>
    `<tr><td>${i + 1}</td><td>${fmt('race', t)}</td><td>${mine.wear[i]}%</td><td>+${mine.lost[i].toFixed(2)} s</td><td>${mine.fuel[i]} kg</td></tr>`).join('')}</tbody></table></details></div>`;
}
