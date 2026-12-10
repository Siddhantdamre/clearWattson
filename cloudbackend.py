"""Receive sensor readings over HTTP and decide whether to alert.

POST /sensor_data  {"ph": 7.1, "turbidity": 0.6}
Keeps the last 24 h in memory and runs alerts.fault_aware_policy on it.
"""
import os
from collections import deque

from flask import Flask, jsonify, request

from alerts import MIN_PER_DAY, fault_aware_policy

app = Flask(__name__)
history = deque(maxlen=MIN_PER_DAY)


@app.route("/sensor_data", methods=["POST"])
def receive_data():
    data = request.get_json(force=True)
    history.append((float(data["ph"]), float(data["turbidity"])))
    ph, turb = [h[0] for h in history], [h[1] for h in history]
    latest = [a for a in fault_aware_policy(ph, turb) if a[0] == len(history) - 1]
    return jsonify({"status": "ok", "alert": {"kind": latest[0][1], "reason": latest[0][2]} if latest else None}), 200


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1")
