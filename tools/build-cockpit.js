// Build the onboard player from the licensed Sonniss 2016 game bundle.
// Keep both the recordings and the assembled player out of source control.
// https://sonniss.com/gameaudiogdc/ · https://sonniss.com/gdc-bundle-license/
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const mirror = 'https://ftpmirror.your.org/pub/misc/sonniss2016/individual/Pole%20Position%20Production%20-%20F1%20Williams%20FW29%202007/';
const take = 'F1_Williams_2007_t3_onboard_driving_at_steady_rpms_accelerations_shutdown_cockpit_DPA4061_';
const acceleration = {
  L: '91d6d40352221930a4296a6b3fc2a0b0f8a6defd5e47a65478765adce982a8b7',
  R: 'fd91ac3d236321767eff15bec8c63f3caed877257ea50dd666428e1e85ad0792',
};
const steady = {
  L: 'd42c2dcab104c8bbab52d3aa8831261764a16affb5e747b521d2d080905ef585',
  R: '7d0b0e7f24c34adad34b6bcb85833e4ae068e2694d03969addd80632bacf9df1',
};
const hz = 96000, rate = 32000;

async function channel(side, start, seconds, hashes) {
  // The source is 24-bit little-endian mono with 680 bytes before the first sample.
  const first = 680 + start * hz * 3, last = first + seconds * hz * 3 - 1;
  const res = await fetch(mirror + take + side + '.wav', {
    headers: { Range: `bytes=${first}-${last}` }, signal: AbortSignal.timeout(30000),
  });
  if (res.status !== 206) throw new Error(`Cockpit download failed (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== hashes[side]) throw new Error('Unexpected cockpit recording');
  // Remove DC and wind rumble. Reverse the opposed mic polarity so the
  // two channels reinforce each other on mono speakers.
  const data = new Float32Array(bytes.length / 3);
  let dc = 0;
  for (let i = 0; i < data.length; i++) {
    const x = bytes.readIntLE(3 * i, 3) / 8388608;
    dc += 0.003 * (x - dc);
    data[i] = (x - dc) * (side === 'L' ? 1 : -0.60);
  }
  return data;
}

// Accumulate engine cycles along the measured pitch curve. Resampling at
// equal cycle intervals removes the donor car's acceleration. Our replay
// then supplies its own speed, shift points and throttle position.
function render(data, start, duration, pitch) {
  const out = [];
  for (let t = 0; t < duration;) {
    const position = (start + t) * hz, j = Math.round(position);
    // Low-pass the cockpit signal before decimating it.
    const x = (data[j - 2] + 4 * data[j - 1] + 6 * data[j] + 4 * data[j + 1] + data[j + 2]) / 16;
    out.push(x);
    if (!pitch) { t += 1 / rate; continue; }
    const q = t / duration * (pitch.length - 1), i = Math.floor(q);
    const frequency = pitch[i] + (pitch[i + 1] - pitch[i]) * (q - i);
    t += 300 / (frequency * rate);
  }
  // Tame the very prominent engine order without losing the gearbox and
  // road noise. Mix out the resonance around 300 Hz using a narrow biquad.
  if (pitch) {
    const omega = 2 * Math.PI * 300 / rate;
    const alpha = Math.sin(omega) / 6, pole = 2 * Math.cos(omega);
    let y1 = 0, y2 = 0;
    let x1 = 0, x2 = 0;
    for (let i = 0; i < out.length; i++) {
      const band = (alpha * (out[i] - x2) + pole * y1 - (1 - alpha) * y2) / (1 + alpha);
      x2 = x1; x1 = out[i];
      y2 = y1; y1 = band;
      out[i] -= 0.43 * band;
    }
  }
  return Float32Array.from(out);
}

function mix(channels, start, duration, pitch) {
  const stereo = channels.map(x => render(x, start, duration, pitch));
  // Join on a complete engine cycle. The lower harmonics repeat every
  // four cycles of the measured 300 Hz component.
  const fade = Math.round(rate * 0.14), cycle = rate / 75;
  const size = pitch ? Math.round(Math.floor((stereo[0].length - fade) / cycle) * cycle) : stereo[0].length;
  const pcm = Buffer.alloc(size * 4);
  for (let i = 0; i < size; i++) {
    for (let side = 0; side < 2; side++) {
      const x = stereo[side];
      let sample = x[i];
      if (pitch && i < fade) {
        const angle = (i / fade) * Math.PI / 2;
        sample = x[i + size] * Math.cos(angle) + sample * Math.sin(angle);
      } else if (!pitch) {
        sample *= Math.sin(Math.PI * i / size);
      }
      pcm.writeInt16LE(Math.round(Math.tanh(sample * 3.25) * 32767), i * 4 + side * 2);
    }
  }
  return pcm.toString('base64');
}

const stereo = (...args) => Promise.all(['L','R'].map(side => channel(side, ...args)));
const [pair, straight] = await Promise.all([stereo(196, 11, acceleration), stereo(84, 8, steady)]);
const player = await readFile(new URL('cockpit-player.js', import.meta.url), 'utf8');
const target = new URL('../public/lib/', import.meta.url);
await mkdir(target, { recursive: true });
await writeFile(new URL('cockpit.js', target), player
  .replace('__LOW__', mix(straight, 0.25, 7.5, [183, 185.5, 188, 189, 190, 190, 188, 187, 185, 184, 183, 182, 182, 182, 183, 184]))
  .replace('__DRIVE__', mix(pair, 6.16, 1.18, [273, 276, 280, 284, 288, 292, 296, 299, 303, 305, 309, 312, 315]))
  .replace('__LIFT__', mix(pair, 8.15, 1.8, [267, 264, 261, 257, 254, 250, 247, 243, 240, 237, 233, 229, 225, 222, 219, 216, 214, 211, 209]))
  .replace('__SHIFT__', mix(pair, 5.96, 0.17)));
console.log('Built the Williams FW29 cockpit player');
