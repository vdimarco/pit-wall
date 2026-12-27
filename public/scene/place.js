// How each place looks. Colours are sRGB; the sun is degrees round from +x and up from the horizon.
export const PLACES = {
  harbour: { sun: [215, 19], warm: 0xffd7a0, top: 0x2f68b4, low: 0xd9cfc6, cloud: 0.42, grass: [0x4a5030, 0x6d6a45], dirt: 0x9a8f7c, kerb: ['#c8281e', '#e9e6df'], hills: 150, hillFrom: 60, sea: true, trees: ['pine', 'round'], density: 0.25, runoff: 0x6c6e72 },
  velodrome: { sun: [150, 30], warm: 0xffe6c2, top: 0x2b69bd, low: 0xc3d7e6, cloud: 0.5, grass: [0x46532b, 0x68703e], dirt: 0x8d7a58, kerb: ['#1f5fae', '#e9e6df'], hills: 60, hillFrom: 260, lake: true, trees: ['oak', 'round', 'poplar'], density: 1.5, runoff: 0x77787a },
  summit: { sun: [235, 20], warm: 0xffdcae, top: 0x245cac, low: 0xc6cdd6, cloud: 0.46, grass: [0x3f4d2a, 0x5c6539], dirt: 0x80705a, kerb: ['#c8281e', '#e9e6df'], hills: 330, hillFrom: 120, trees: ['spruce', 'spruce', 'spruce', 'oak'], density: 2.6, runoff: 0x707276 },
  marsh: { sun: [120, 16], warm: 0xffd09a, top: 0x3a6fb2, low: 0xe2cfc0, cloud: 0.6, grass: [0x4f5a30, 0x75734a], dirt: 0x8b7d5e, kerb: ['#c8281e', '#e9e6df'], hills: 14, hillFrom: 420, lake: true, trees: ['oak', 'poplar', 'bush'], density: 0.55, runoff: 0x85857f },
  dunes: { sun: [200, 13], warm: 0xffdcb4, top: 0x2c5ca6, low: 0xf2c79c, cloud: 0.4, grass: [0xe4cbae, 0xd6b190], dirt: 0xb08a62, kerb: ['#c8281e', '#e9e6df'], hills: 16, hillFrom: 260, lake: true, trees: ['palm', 'palm', 'palm', 'bush'], density: 0.5, runoff: 0x8b857a, sand: true },
};
export const WET = [{ sun: 4.8, sky: 1, fog: 0.00016 }, { sun: 0.9, sky: 0.8, fog: 0.0005 }, { sun: 0.35, sky: 0.62, fog: 0.0013 }];
