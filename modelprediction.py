"""Water-quality decision for one reading stream.

The old version trained a RandomForest on three hand-typed rows and printed a prediction:
three rows cannot train a classifier, and a forest cannot tell a drifting probe from dirty
water. Until labelled field data exists, the decision is the rule-based, fault-aware policy
in alerts.py (measured in docs/results/bench.json).
"""
from alerts import fault_aware_policy

if __name__ == "__main__":
    ph = [7.2 + 0.01 * (i % 3) for i in range(30)] + [5.4 + 0.01 * (i % 3) for i in range(30)]  # a sudden drop
    turbidity = [0.5] * 30 + [8.0] * 30  # with dirty water
    for t, kind, reason in fault_aware_policy(ph, turbidity):
        print(t, kind, reason)
