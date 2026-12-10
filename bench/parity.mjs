// Writes 3 simulated weeks plus the JS policy's alerts, so alerts.py can be checked against them.
// Usage: node bench/parity.mjs && python alerts.py --parity docs/results/parity_stream.json
import { writeFileSync, mkdirSync } from 'node:fs';
import { simulate, faultAwarePolicy } from '../docs/engine.mjs';

const round = v => Math.round(v * 1e4) / 1e4; // both sides read the same rounded numbers
const cases = [1, 2, 3].map(seed => {
  const s = simulate(seed);
  const view = { ...s, measuredPh: Float64Array.from(s.measuredPh, round), turbidity: Float64Array.from(s.turbidity, round) };
  return { seed, ph: Array.from(view.measuredPh), turbidity: Array.from(view.turbidity), alerts: faultAwarePolicy(view).map(({ t, kind }) => ({ t, kind })) };
});
mkdirSync('docs/results', { recursive: true });
writeFileSync('docs/results/parity_stream.json', JSON.stringify({ cases }));
console.log(cases.map(c => `seed ${c.seed}: ${c.alerts.length} alerts`).join('\n'));
