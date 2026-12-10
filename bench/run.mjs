// 20 simulated weeks (one seed each): threshold policy vs fault-aware policy.
// Writes docs/results/bench.json. Usage: node bench/run.mjs [--seeds 20]
import { writeFileSync, mkdirSync } from 'node:fs';
import { simulate, thresholdPolicy, faultAwarePolicy, score } from '../docs/engine.mjs';

const i = process.argv.indexOf('--seeds'); const SEEDS = i > 0 ? +process.argv[i + 1] : 20;
const policies = { threshold: thresholdPolicy, faultAware: faultAwarePolicy };
const out = { config: { seeds: SEEDS, daysPerSeed: 7, sampleEveryMinutes: 1, contaminationEventsPerSeed: 2 }, policies: {} };
let skipped = 0;
for (let seed = 1; seed <= SEEDS; seed++) skipped += simulate(seed).skipped;
out.config.episodesThatCouldNotBePlaced = skipped;
for (const [name, policy] of Object.entries(policies)) {
  const agg = { events: 0, detected: 0, delays: [], falseContaminationAlerts: 0, falseCauses: {}, sensorAlerts: 0, maintenanceAlerts: 0 };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const s = simulate(seed), r = score(s, policy(s));
    agg.events += r.events; agg.detected += r.detected; agg.delays.push(...r.delays);
    agg.falseContaminationAlerts += r.falseContaminationAlerts; agg.sensorAlerts += r.sensorAlerts; agg.maintenanceAlerts += r.maintenanceAlerts;
    for (const [k, v] of Object.entries(r.falseCauses)) agg.falseCauses[k] = (agg.falseCauses[k] || 0) + v;
  }
  const d = [...agg.delays].sort((a, b) => a - b);
  agg.medianDelayMin = d[d.length >> 1]; agg.maxDelayMin = d[d.length - 1];
  agg.falseContaminationAlertsPerWeek = agg.falseContaminationAlerts / SEEDS;
  delete agg.delays;
  out.policies[name] = agg;
}
mkdirSync('docs/results', { recursive: true });
writeFileSync('docs/results/bench.json', JSON.stringify(out, null, 1) + '\n');
console.log('| policy | events caught | median / max delay | false "contaminated" alerts per week | caused by | sensor-fault alerts | recalibration reminders |');
console.log('|---|---|---|---|---|---|---|');
for (const [n, a] of Object.entries(out.policies)) {
  const causes = Object.entries(a.falseCauses).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ') || '-';
  console.log(`| ${n} | ${a.detected}/${a.events} | ${a.medianDelayMin} / ${a.maxDelayMin} min | ${a.falseContaminationAlertsPerWeek.toFixed(1)} | ${causes} | ${a.sensorAlerts} | ${a.maintenanceAlerts} |`);
}
