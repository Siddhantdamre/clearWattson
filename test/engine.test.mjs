import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firmwareOriginal, firmwareFixed, phToAdc, simulate, thresholdPolicy, faultAwarePolicy, score, SAFE_PH } from '../docs/engine.mjs';

test('firmware bug: the original averaging reports ~k/40 of the true pH for the first readings after boot', () => {
  const adc = Array(45).fill(phToAdc(7.2));
  const o = firmwareOriginal(adc);
  assert.ok(o[0] < 0.3, `first reading ${o[0]}`);
  assert.ok(o[9] < SAFE_PH[0], 'still below the safe band after 10 readings: a false alarm on every boot');
  assert.ok(Math.abs(o[44] - 7.2) < 0.05, 'correct once the buffer is full');
  const f = firmwareFixed(adc);
  assert.ok(f.every(v => Math.abs(v - 7.2) < 0.05), 'fixed version is right from the first reading');
});

test('simulator is seeded and labels events and faults', () => {
  const a = simulate(3), b = simulate(3);
  assert.deepEqual(Array.from(a.measuredPh.slice(0, 100)), Array.from(b.measuredPh.slice(0, 100)));
  assert.equal(a.events.length, 2);
  assert.deepEqual([...new Set(a.faults.map(f => f.type))].sort(), ['drift', 'dropout', 'reboot', 'spike', 'stuck']);
});

test('clean water with benign rain produces no contamination alert from either policy', () => {
  const s = simulate(5, { events: 0, faults: [] });
  assert.equal(thresholdPolicy(s).length, 0);
  assert.equal(faultAwarePolicy(s).filter(a => a.kind === 'contamination').length, 0);
});

test('a disconnected probe is a sensor alert, not contamination', () => {
  const s = simulate(7, { events: 0, faults: ['dropout'] });
  const a = faultAwarePolicy(s);
  assert.ok(a.some(x => x.kind === 'sensor'));
  assert.equal(a.filter(x => x.kind === 'contamination').length, 0);
  assert.ok(thresholdPolicy(s).length > 0, 'the threshold policy texts "contaminated" for a loose cable');
});

test('slow electrode drift becomes a recalibration reminder, at most once a day', () => {
  const s = simulate(8, { events: 0, faults: ['drift'] });
  const a = faultAwarePolicy(s);
  assert.equal(a.filter(x => x.kind === 'contamination').length, 0);
  const m = a.filter(x => x.kind === 'maintenance');
  assert.ok(m.length >= 1 && m.length <= 3, `${m.length} reminders`);
});

test('real contamination is still caught by the fault-aware policy, within 15 minutes', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const s = simulate(seed, { faults: [] });
    const r = score(s, faultAwarePolicy(s));
    assert.equal(r.detected, r.events, `seed ${seed}`);
    assert.ok(Math.max(...r.delays) <= 15, `seed ${seed} delays ${r.delays}`);
  }
});

test('headline: far fewer false contamination alerts, no missed events (20 seeds)', () => {
  let th = 0, fa = 0, missed = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const s = simulate(seed);
    th += score(s, thresholdPolicy(s)).falseContaminationAlerts;
    const r = score(s, faultAwarePolicy(s)); fa += r.falseContaminationAlerts; missed += r.events - r.detected;
  }
  assert.equal(missed, 0);
  assert.ok(fa * 10 < th, `fault-aware ${fa} vs threshold ${th}`);
});

test('pinned limitation: a value frozen outside the band looks like contamination until the stuck check fires', () => {
  const s = simulate(11, { events: 0, faults: ['stuck'] });
  const c = faultAwarePolicy(s).filter(x => x.kind === 'contamination');
  const stuck = s.faults[0];
  assert.ok(c.every(a => a.t >= stuck.start && a.t < stuck.start + 30), 'any false alarm happens in the first 30 min of the freeze');
});
