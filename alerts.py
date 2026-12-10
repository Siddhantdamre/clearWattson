"""Fault-aware alert policy for the backend: a line-for-line port of faultAwarePolicy in docs/engine.mjs.

A cheap pH probe fails in ways that look like contamination. Before texting "contaminated",
classify why a reading is out of band:
  - outside 2..12 pH                         -> sensor fault (no water reads 0)
  - no change at all for 30 min              -> sensor fault (frozen reading)
  - first 40 min after a gap / reboot        -> ignored (firmware warm-up)
  - fewer than 5 consecutive out-of-band min -> wait (glitch)
  - turbidity > 5 NTU for 5 min, or pH out of band after a fast change (>= 0.5) -> contamination
  - pH out of band after a slow approach     -> maintenance (recalibrate the probe)

Parity with the JS version is checked in CI: python alerts.py --parity docs/results/parity_stream.json
"""
import json
import statistics
import sys

SAFE_PH = (6.5, 8.5)
TURB_LIMIT = 5.0
MIN_PER_DAY = 1440
HOLD = {"contamination": 60, "sensor": 360, "maintenance": MIN_PER_DAY}


def fault_aware_policy(ph, turbidity, confirm=5, stuck_window=30):
    """ph, turbidity: per-minute readings. Returns a list of (t, kind, reason)."""
    alerts, last = [], {k: float("-inf") for k in HOLD}

    def emit(t, kind, reason):
        if t - last[kind] >= HOLD[kind]:
            alerts.append((t, kind, reason))
            last[kind] = t

    run, warm, prev_valid, episode = 0, 0, True, None
    for t, (p, tb) in enumerate(zip(ph, turbidity)):
        if not (2 <= p <= 12):
            emit(t, "sensor", f"pH reads {p:.2f}: probe disconnected?")
            run, prev_valid = 0, False
            continue
        if not prev_valid:
            warm = 40
        prev_valid = True
        if t >= stuck_window:
            window = ph[t - stuck_window + 1: t + 1]
            if max(window) - min(window) < 1e-6:
                emit(t, "sensor", f"pH frozen at {p:.2f} for {stuck_window} min")
                run = 0
                continue
        if warm > 0:
            warm -= 1
            continue
        out = p < SAFE_PH[0] or p > SAFE_PH[1]
        run = run + 1 if out else 0
        if not out:
            episode = None
        if tb > TURB_LIMIT and t >= 4 and all(turbidity[t - k] > TURB_LIMIT for k in (1, 2, 3, 4)):
            emit(t, "contamination", f"turbidity {tb:.1f} NTU for 5 min")
            continue
        if run < confirm:
            continue
        if episode is None:
            recent = statistics.median(ph[t - 9: t + 1])
            lo, hi = max(0, t - run - 60), max(1, t - run)
            before = statistics.median(ph[lo:hi])
            episode = "contamination" if abs(recent - before) >= 0.5 else "maintenance"
        if episode == "contamination":
            emit(t, "contamination", f"pH {p:.2f}: fast change out of band")
        else:
            emit(t, "maintenance", f"pH {p:.2f} out of band with clear water and a slow approach: recalibrate the probe")
    return alerts


def _parity(path):
    data = json.load(open(path, encoding="utf-8"))
    ok = True
    for case in data["cases"]:
        py = [(t, k) for t, k, _ in fault_aware_policy(case["ph"], case["turbidity"])]
        js = [(a["t"], a["kind"]) for a in case["alerts"]]
        if py != js:
            ok = False
            print(f"seed {case['seed']}: MISMATCH python={py[:5]}... js={js[:5]}...")
        else:
            print(f"seed {case['seed']}: {len(py)} alerts identical")
    return ok


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--parity":
        sys.exit(0 if _parity(sys.argv[2]) else 1)
    print(__doc__)
