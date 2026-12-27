// Everything here is invented: teams, drivers, parts and circuits.
export const BUDGET = 100;

export const PARTS = {
  engine: {
    label: 'Engine',
    items: [
      { id: 'kestrel', name: 'Kestrel', cost: 18, power: 690, heat: 1.0, mass: 0, note: 'Modest power, easy to cool' },
      { id: 'aurora', name: 'Aurora', cost: 26, power: 722, heat: 0.85, mass: -5, note: 'Light and cool running' },
      { id: 'tornado', name: 'Tornado', cost: 29, power: 766, heat: 1.35, mass: 3, note: 'Big power, runs hot' },
    ],
  },
  aero: {
    label: 'Aero package',
    items: [
      { id: 'needle', name: 'Needle', cost: 18, cl: 2.7, cd: 0.94, note: 'Slippery, little downforce' },
      { id: 'blade', name: 'Blade', cost: 22, cl: 3.4, cd: 1.14, note: 'All-rounder' },
      { id: 'anvil', name: 'Anvil', cost: 28, cl: 4.1, cd: 1.56, note: 'Glued down, draggy' },
    ],
  },
  suspension: {
    label: 'Suspension',
    items: [
      { id: 'steel', name: 'Steel', cost: 10, grip: 1.0, tol: 0.8, note: 'Cheap and forgiving' },
      { id: 'rocker', name: 'Rocker', cost: 18, grip: 1.022, tol: 0.65, note: 'More grip, hates bumps' },
      { id: 'hydra', name: 'Hydra', cost: 22, grip: 1.036, tol: 1.15, note: 'Grip that soaks up bumps' },
    ],
  },
  brakes: {
    label: 'Brakes',
    items: [
      { id: 'stock', name: 'Stock', cost: 6, brake: 1.0, note: 'Does the job' },
      { id: 'carbon', name: 'Carbon XR', cost: 14, brake: 1.09, note: 'Brake later' },
    ],
  },
  driver: {
    label: 'Driver',
    items: [
      { id: 'okafor', name: 'N. Okafor', cost: 12, pace: 0.978, care: 1.0, wet: 0.985, steady: 0.75, feel: 1, pref: 0, note: 'Promising rookie' },
      { id: 'lindqvist', name: 'E. Lindqvist', cost: 18, pace: 0.986, care: 1.22, wet: 0.99, steady: 0.9, feel: 3, pref: -0.008, note: 'Tyre whisperer' },
      { id: 'moreau', name: 'C. Moreau', cost: 20, pace: 0.984, care: 1.0, wet: 1.04, steady: 0.82, feel: 2, pref: -0.015, note: 'Rain specialist' },
      { id: 'tanaka', name: 'R. Tanaka', cost: 26, pace: 1.002, care: 1.05, wet: 1.0, steady: 0.93, feel: 3, pref: 0, note: 'Metronome' },
      { id: 'vasquez', name: 'I. Vasquez', cost: 30, pace: 1.018, care: 0.86, wet: 1.01, steady: 0.8, feel: 2, pref: 0.02, note: 'Fastest, hard on tyres' },
    ],
  },
  crew: {
    label: 'Pit crew',
    items: [
      { id: 'weekend', name: 'Weekenders', cost: 4, stop: 3.6, note: '3.6 s stops' },
      { id: 'solid', name: 'Solid', cost: 9, stop: 2.8, note: '2.8 s stops' },
      { id: 'elite', name: 'Elite', cost: 16, stop: 2.1, note: '2.1 s stops' },
    ],
  },
};

export const SETUP = [
  { id: 'fwing', label: 'Front wing', min: 1, max: 11, def: 6, lo: 'Less front grip', hi: 'Pointier' },
  { id: 'rwing', label: 'Rear wing', min: 1, max: 11, def: 6, lo: 'Low drag', hi: 'Planted' },
  { id: 'gear', label: 'Gearing', min: 1, max: 11, def: 6, lo: 'Acceleration', hi: 'Top speed' },
  { id: 'ride', label: 'Ride height', min: 1, max: 11, def: 6, lo: 'Low', hi: 'High' },
  { id: 'stiff', label: 'Stiffness', min: 1, max: 11, def: 6, lo: 'Soft', hi: 'Stiff' },
  { id: 'bias', label: 'Brake bias', min: 50, max: 62, def: 56, lo: 'Rear', hi: 'Front' },
  { id: 'cooling', label: 'Cooling', min: 1, max: 11, def: 6, lo: 'Closed', hi: 'Open' },
];

// grip per rain level: [dry, damp, heavy rain]
export const TYRES = {
  soft: { name: 'Soft', grip: [1.75, 1.22, 0.86], wear: 0.135, ideal: 26, color: '#ff4d4d' },
  medium: { name: 'Medium', grip: [1.715, 1.21, 0.85], wear: 0.072, ideal: 32, color: '#ffd23f' },
  hard: { name: 'Hard', grip: [1.68, 1.19, 0.84], wear: 0.034, ideal: 36, color: '#e8e8e8' },
  inter: { name: 'Inter', grip: [1.55, 1.45, 1.22], wear: 0.06, ideal: 24, color: '#3ddc84' },
  wet: { name: 'Wet', grip: [1.42, 1.34, 1.36], wear: 0.05, ideal: 22, color: '#4da3ff' },
};

// pts are shape only; each circuit is rescaled to its length in metres.
export const TRACKS = [
  { id: 'harbour', name: 'Port Verane', kind: 'Street circuit', length: 3900, bump: 0.85,
    pts: [[10,80],[10,30],[22,18],[40,22],[44,40],[58,44],[62,20],[82,14],[92,28],[78,42],[90,60],[80,78],[60,70],[48,84],[24,90]] },
  { id: 'velodrome', name: 'Altamira Ring', kind: 'Power circuit', length: 5700, bump: 0.2,
    pts: [[8,70],[10,25],[20,14],[30,24],[34,44],[46,40],[70,10],[90,12],[94,30],[72,60],[82,72],[76,86],[50,82],[20,84]] },
  { id: 'summit', name: 'Kaldberg', kind: 'Mountain sweepers', length: 5300, bump: 0.45,
    pts: [[12,60],[8,35],[22,16],[42,26],[58,12],[80,16],[92,34],[82,48],[62,44],[52,58],[72,66],[88,82],[68,92],[42,78],[24,86]] },
  { id: 'marsh', name: 'Fenwick Park', kind: 'Old airfield', length: 4600, bump: 0.6,
    pts: [[10,75],[14,20],[30,12],[88,18],[92,32],[60,38],[54,52],[86,58],[90,80],[72,88],[58,70],[36,66],[26,88]] },
  { id: 'dunes', name: 'Qasr Sands', kind: 'Hot and twisty', length: 4900, bump: 0.3,
    pts: [[8,50],[16,22],[36,14],[46,30],[60,32],[68,14],[88,20],[86,44],[68,50],[72,64],[92,70],[82,88],[56,80],[46,62],[30,68],[28,86],[12,80]] },
];
