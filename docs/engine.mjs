// clearWattson engine: firmware model, seeded water + sensor-fault simulator, two alert policies.
// Dependency-free; runs in Node and the browser.
//
// The question: a cheap pH probe fails in ways that look like contamination (drift, a loose
// cable reading 0, a frozen value, a glitch, the firmware's own boot artefact). Does a
// fault-aware policy cut false "contaminated!" SMS without missing real events?

export function makeRng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: n => Math.floor(next() * n), normal: () => Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next()), range: (a, b) => a + (b - a) * next() };
}

// ---------------------------------------------------------------------------
// Firmware: the repo's phsensor.ino averaging, and the fixed version.
// ADC counts (0..1023) -> voltage -> pH = 3.5 * V + offset.
export const PH_PER_VOLT = 3.5;
export const phToAdc = ph => Math.max(0, Math.min(1023, Math.round((ph / PH_PER_VOLT) * 1024 / 5)));

// Original: a 40-slot buffer initialised to zero, averaged over all 40 slots from the first
// reading on, with integer division. For the first 39 readings after boot the zeros drag the
// result down: reading k reports roughly k/40 of the true pH.
export function firmwareOriginal(adcReadings, n = 40) {
  const buf = new Array(n).fill(0); let i = 0;
  return adcReadings.map(a => { buf[i++] = a; if (i === n) i = 0; const avg = Math.trunc(buf.reduce((s, v) => s + v, 0) / n); return PH_PER_VOLT * avg * 5 / 1024; });
}
// Fixed: average only the slots filled so far, keep the fraction (float).
export function firmwareFixed(adcReadings, n = 40) {
  const buf = []; return adcReadings.map(a => { buf.push(a); if (buf.length > n) buf.shift(); return PH_PER_VOLT * (buf.reduce((s, v) => s + v, 0) / buf.length) * 5 / 1024; });
}

// ---------------------------------------------------------------------------
// Simulator: one sample per minute.
// Water: pH 7.2 with a +/-0.08 daily cycle and noise; turbidity ~0.5 NTU lognormal, with
// benign rain episodes (turbidity up to 2-4 NTU, pH -0.1) that should NOT trigger an alert.
// Contamination events: pH shifts by 1.3-2.0 (either way) and turbidity rises to 6-20 NTU for 1-6 h.
// Sensor faults (the water is fine): drift, dropout (reads 0), stuck value, glitch spikes, reboots.
export const MIN_PER_DAY = 1440;

export function simulate(seed, { days = 7, events = 2, faults = ['drift', 'dropout', 'stuck', 'spike', 'reboot'] } = {}) {
  const r = makeRng(seed);
  const N = days * MIN_PER_DAY;
  const truePh = new Float64Array(N), turb = new Float64Array(N);
  const contam = new Uint8Array(N), fault = new Array(N).fill(null);
  let rain = 0;
  for (let t = 0; t < N; t++) {
    if (rain <= 0 && r.next() < 1 / (2 * MIN_PER_DAY)) rain = 120 + r.int(240);
    const rainy = rain-- > 0;
    truePh[t] = 7.2 + 0.08 * Math.sin((2 * Math.PI * t) / MIN_PER_DAY) + 0.02 * r.normal() - (rainy ? 0.1 : 0);
    turb[t] = 0.5 * Math.exp(0.15 * r.normal()) + (rainy ? 2 + 2 * r.next() : 0);
  }
  const placed = [];
  // keep episodes 3 h apart so no policy window (<= 90 min) sees two of them at once
  const free = (a, b) => placed.every(([s, e]) => b < s - 180 || a > e + 180);
  let skipped = 0;
  const place = len => { for (let k = 0; k < 200; k++) { const s = MIN_PER_DAY / 2 + r.int(N - len - MIN_PER_DAY); if (free(s, s + len)) { placed.push([s, s + len]); return s; } } skipped++; return -1; };
  const eventList = [];
  for (let e = 0; e < events; e++) {
    const len = 60 + r.int(300), s = place(len); if (s < 0) continue;
    const shift = (r.next() < 0.5 ? -1 : 1) * r.range(1.3, 2.0), nt = r.range(6, 20);
    for (let t = s; t < s + len; t++) { const ramp = Math.min(1, (t - s) / 15); truePh[t] += ramp * shift; turb[t] += ramp * nt; contam[t] = 1; }
    eventList.push({ start: s, end: s + len });
  }
  // measured pH = true pH through a sensor that may be faulty
  const measured = Float64Array.from(truePh, v => v + 0.01 * r.normal());
  const faultList = [];
  for (const f of faults) {
    if (f === 'drift') { // electrode ageing: linear drift of 1.5-2.5 pH over 2-3 days, then recalibrated
      const len = 2 * MIN_PER_DAY + r.int(MIN_PER_DAY), s = place(len); if (s < 0) continue;
      const total = (r.next() < 0.5 ? -1 : 1) * r.range(1.5, 2.5);
      for (let t = s; t < s + len; t++) { measured[t] += total * (t - s) / len; fault[t] = 'drift'; }
      faultList.push({ type: f, start: s, end: s + len });
    } else if (f === 'dropout') { // loose cable: ADC reads 0 for 10-90 min
      const len = 10 + r.int(80), s = place(len); if (s < 0) continue;
      for (let t = s; t < s + len; t++) { measured[t] = 0; fault[t] = 'dropout'; }
      faultList.push({ type: f, start: s, end: s + len });
    } else if (f === 'stuck') { // frozen reading (hung ADC / stale MQTT retain) for 2-8 h, frozen outside the safe band
      const len = 120 + r.int(360), s = place(len); if (s < 0) continue;
      const v = r.next() < 0.5 ? r.range(5.6, 6.3) : r.range(8.7, 9.4);
      for (let t = s; t < s + len; t++) { measured[t] = v; fault[t] = 'stuck'; }
      faultList.push({ type: f, start: s, end: s + len });
    } else if (f === 'spike') { // electrical glitches: 6 isolated single-sample spikes
      for (let k = 0; k < 6; k++) { const t = place(1); if (t < 0) continue; measured[t] += (r.next() < 0.5 ? -1 : 1) * r.range(2, 4); fault[t] = 'spike'; faultList.push({ type: f, start: t, end: t + 1 }); }
    } else if (f === 'reboot') { // two power cycles: the original firmware's boot artefact
      for (let k = 0; k < 2; k++) {
        const s = place(40); if (s < 0) continue;
        const adc = Array.from({ length: 40 }, (_, i) => phToAdc(truePh[s + i]));
        const boot = firmwareOriginal(adc);
        for (let i = 0; i < 40; i++) { measured[s + i] = boot[i]; fault[s + i] = 'reboot'; }
        faultList.push({ type: f, start: s, end: s + 40 });
      }
    }
  }
  return { N, truePh, measuredPh: measured, turbidity: turb, contam, fault, events: eventList, faults: faultList, skipped };
}

// ---------------------------------------------------------------------------
// Policies. Each returns a list of alerts { t, kind, reason } (kind: contamination | sensor | maintenance)
// with a hold-off per kind so one episode does not send hundreds of SMS (threshold policy: 60 min).
export const SAFE_PH = [6.5, 8.5]; // common operational band (e.g. US EPA secondary standard)
export const TURB_LIMIT = 5;       // NTU

// The repo's implicit policy: alert whenever a reading leaves the band.
export function thresholdPolicy(s) {
  const alerts = []; let last = -Infinity;
  for (let t = 0; t < s.N; t++) {
    const ph = s.measuredPh[t];
    if ((ph < SAFE_PH[0] || ph > SAFE_PH[1] || s.turbidity[t] > TURB_LIMIT) && t - last >= 60) { alerts.push({ t, kind: 'contamination', reason: `pH ${ph.toFixed(2)}, turbidity ${s.turbidity[t].toFixed(1)}` }); last = t; }
  }
  return alerts;
}

const median = a => { const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

// Fault-aware policy: classify why a reading is out of band before texting anyone.
//  - outside 2..12 pH            -> sensor fault (no water reads 0)
//  - no change at all for 30 min -> sensor fault (real water is never perfectly still)
//  - single-sample excursion     -> glitch, wait for confirmation (5 consecutive minutes)
//  - first 40 min after a gap/boot are ignored (firmware warm-up)
//  - pH out of band, but within 0.5 of where it was in the hour before the excursion began -> slow drift: maintenance
//  - turbidity above the limit for 5 min, or pH out of band after a fast change (>= 0.5) -> contamination
export function faultAwarePolicy(s, { confirm = 5, stuckWindow = 30 } = {}) {
  const alerts = []; const last = { contamination: -Infinity, sensor: -Infinity, maintenance: -Infinity };
  // hold-off per kind: contamination re-alerts hourly, a sensor fault every 6 h, a recalibration reminder daily
  const HOLD = { contamination: 60, sensor: 360, maintenance: MIN_PER_DAY };
  const emit = (t, kind, reason) => { if (t - last[kind] >= HOLD[kind]) { alerts.push({ t, kind, reason }); last[kind] = t; } };
  let run = 0, warm = 0, prevValid = true, episode = null;
  for (let t = 0; t < s.N; t++) {
    const ph = s.measuredPh[t], tb = s.turbidity[t];
    const physical = ph >= 2 && ph <= 12;
    if (!physical) { emit(t, 'sensor', `pH reads ${ph.toFixed(2)}: probe disconnected?`); run = 0; prevValid = false; continue; }
    if (!prevValid) warm = 40; prevValid = true;
    if (t >= stuckWindow) {
      let lo = Infinity, hi = -Infinity; for (let k = t - stuckWindow + 1; k <= t; k++) { lo = Math.min(lo, s.measuredPh[k]); hi = Math.max(hi, s.measuredPh[k]); }
      if (hi - lo < 1e-6) { emit(t, 'sensor', `pH frozen at ${ph.toFixed(2)} for ${stuckWindow} min`); run = 0; continue; }
    }
    // the reboot artefact is a ramp up from near zero; it is caught by the physical check while < 2,
    // and the warm-up window covers the rest of the ramp
    if (warm > 0) { warm--; continue; }
    const out = ph < SAFE_PH[0] || ph > SAFE_PH[1];
    run = out ? run + 1 : 0;
    if (!out) episode = null;
    if (tb > TURB_LIMIT && t >= 4 && [1, 2, 3, 4].every(k => s.turbidity[t - k] > TURB_LIMIT)) { emit(t, 'contamination', `turbidity ${tb.toFixed(1)} NTU for 5 min`); continue; }
    if (run < confirm) continue;
    if (!episode) {
      // how did we get out of band? compare the last 10 min with the hour before the excursion began
      const recent = median(Array.from(s.measuredPh.subarray(t - 9, t + 1)));
      const before = median(Array.from(s.measuredPh.subarray(Math.max(0, t - run - 60), Math.max(1, t - run))));
      episode = Math.abs(recent - before) >= 0.5 ? 'contamination' : 'maintenance';
    }
    if (episode === 'contamination') emit(t, 'contamination', `pH ${ph.toFixed(2)}: fast change out of band`);
    else emit(t, 'maintenance', `pH ${ph.toFixed(2)} out of band with clear water and a slow approach: recalibrate the probe`);
  }
  return alerts;
}

// ---------------------------------------------------------------------------
// Scoring: an alert of kind "contamination" is a true alarm if it falls inside a contamination
// event (or within 30 min after it). Event recall = events with >= 1 true alarm; delay = minutes
// from event start to the first true alarm. Every other contamination alert is a false alarm,
// and we record which fault (if any) was active when it fired.
export function score(s, alerts) {
  const contamAlerts = alerts.filter(a => a.kind === 'contamination');
  const inEvent = a => s.events.find(e => a.t >= e.start && a.t <= e.end + 30);
  const detected = s.events.map(e => { const first = contamAlerts.find(a => a.t >= e.start && a.t <= e.end + 30); return first ? first.t - e.start : null; });
  const falseAlarms = contamAlerts.filter(a => !inEvent(a));
  const causes = {};
  for (const a of falseAlarms) { const c = s.fault[a.t] || 'none (benign water)'; causes[c] = (causes[c] || 0) + 1; }
  return {
    events: s.events.length,
    detected: detected.filter(d => d !== null).length,
    delays: detected.filter(d => d !== null),
    falseContaminationAlerts: falseAlarms.length,
    falseCauses: causes,
    sensorAlerts: alerts.filter(a => a.kind === 'sensor').length,
    maintenanceAlerts: alerts.filter(a => a.kind === 'maintenance').length,
  };
}
