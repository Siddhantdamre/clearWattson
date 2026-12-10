# clearWattson: is it the water, or the sensor?

[![CI](https://github.com/Siddhantdamre/clearWattson/actions/workflows/ci.yml/badge.svg)](https://github.com/Siddhantdamre/clearWattson/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/demo-GitHub%20Pages-2DA44E)](https://siddhantdamre.github.io/clearWattson/)

A water-quality monitor: an Arduino pH probe → MQTT/HTTP → a Flask backend → SMS alerts.

The weak point of any such system is not the model. A cheap pH probe fails in ways that look exactly like contamination: an ageing electrode drifts, a loose cable reads 0, a hung ADC freezes, an electrical glitch spikes. And this repo's own firmware misread pH for ~36 readings after every power-on.

**Measured over 20 simulated weeks** (`npm run bench`, [`docs/results/bench.json`](docs/results/bench.json)):

| alert policy | real events caught | median / max time to alert | false "contaminated" texts per week | what caused them |
|---|---|---|---|---|
| threshold: alert when pH leaves 6.5–8.5 or turbidity > 5 NTU (the repo's implicit rule) | 40/40 | 5 / 10 min | **43.0** | drift 565, spike 120, stuck 106, reboot 40, dropout 29 |
| fault-aware (`docs/engine.mjs`, `alerts.py`) | 40/40 | 9 / 14 min | **1.0** | stuck 20 |

The fault-aware policy sends sensor faults to a separate "check the probe" channel (79 alerts in 20 weeks) and slow drift to a daily "recalibrate" reminder (30). The cost is about 4 minutes of extra median delay on real events.

**How it decides**, before texting anyone:

- pH outside 2–12 → sensor fault (no water reads 0)
- no change at all for 30 minutes → sensor fault (real water is never perfectly still)
- the first 40 minutes after a gap or reboot → ignored (firmware warm-up)
- fewer than 5 consecutive out-of-band minutes → wait (glitch)
- turbidity > 5 NTU for 5 minutes, or pH out of band after a fast change (≥ 0.5 vs the hour before) → **contamination**
- pH out of band after a slow approach while the water is clear → **recalibrate the probe**

## Bugs fixed on the way

- **Firmware boot artefact** (`phsensor.ino`). The 40-slot moving average started as zeros and was always divided by 40, so reading *k* after power-on reported about *k*/40 of the true pH. That is 0.17 instead of 7.2 on the first reading, and below 6.5 for ~36 readings: a "contamination" alarm on every reboot. Now only filled slots are averaged, as a float. `firmwareOriginal` / `firmwareFixed` in `docs/engine.mjs` mirror both versions, and a test pins the bug.
- `modelprediction.py` trained a RandomForest on three hand-typed rows. Three rows cannot train a classifier, so it is replaced by the measured rule-based policy until labelled field data exists.
- `smsalerts.py` sent a hard-coded contamination SMS as soon as it was imported. Credentials now come from the environment.
- `mqttdatatransmission.py` used the paho-mqtt 1.x constructor, which 2.x rejects. `flaskapi.py` and `phsensor.c` were byte-identical copies of `cloudbackend.py` and `phsensor.ino`, so they were removed.

## Try it

```bash
npm test                     # 8 tests, no dependencies (Node >= 20)
npm run demo                 # http://localhost:8080: one simulated week, either policy, every alert vs ground truth
npm run bench                # the table above
node bench/parity.mjs && python alerts.py --parity docs/results/parity_stream.json   # Python port == JS policy
pip install -r requirements.txt && python cloudbackend.py                            # POST {"ph": 7.1, "turbidity": 0.6} to /sensor_data
```

## Layout

| path | what |
|---|---|
| `phsensor.ino` | Arduino pH reader (fixed averaging) |
| `mqttdatatransmission.py`, `cloudbackend.py` | transport and the backend that decides whether to alert |
| `alerts.py` | the fault-aware policy in Python (checked against the JS version in CI) |
| `smsalerts.py` | Twilio sender |
| `docs/engine.mjs` | simulator, firmware model, both policies, scoring |
| `docs/index.html` | Pages demo |
| `displaysensordata.js` | an unconnected React dashboard sketch, kept as is |

## Limitations

- **The numbers come from a simulator I wrote.** Fault shapes, rates and the contamination signature (pH shift ≥ 1.3 with turbidity 6–20 NTU) are my assumptions. The policy was designed knowing them. The benchmark shows that the policies differ on these failure modes; it is not a field result. In particular, contamination that moves pH slowly with clear water would be filed as "recalibrate", and benign rain was modelled below the 5 NTU limit.
- The frozen-reading check needs 30 identical minutes. A value frozen outside the band can trigger contamination alerts before that (all 20 remaining false alerts). It also assumes readings carry noise, so firmware that heavily averages and quantises could produce identical consecutive values on healthy water. Check on real traces before shortening the window.
- The firmware fix compiles in principle but was **not flashed to hardware**.
- The 6.5–8.5 band is a common operational range (e.g. the US EPA secondary standard), not a health limit.

## What the owner still needs to do

Record a week of real probe output (including a reboot and an unplugged cable), replay it through `alerts.py`, and commit the trace. That is the step that turns the simulated result into a real one.

## License

MIT
