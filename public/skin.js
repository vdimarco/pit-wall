// Each screen takes its colours from the player's team or from the circuit. Dark text must stay
// readable on the team's colour, whatever they picked, so very dark colours are lifted first.
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const blend = (a, b, u) => a.map((v, i) => v + (b[i] - v) * u);
const light = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

export function skin(color) {
  let paint = rgb(/^#[\da-f]{6}$/i.test(color) ? color : '#ff5a36');
  while (light(paint) < 0.26) paint = blend(paint, [255, 255, 255], 0.08);
  return { paint: hex(paint), dark: hex(blend(paint, [0, 0, 0], 0.88)), deep: hex(blend(paint, [0, 0, 0], 0.8)) };
}
export function dress(color) {
  const { paint, dark, deep } = skin(color);
  for (const [name, value] of [['--livery', paint], ['--accent', paint], ['--dark', dark], ['--deep', deep]]) document.documentElement.style.setProperty(name, value);
}
