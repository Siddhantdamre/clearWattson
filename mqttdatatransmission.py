"""Publish simulated pH readings over MQTT (broker from MQTT_BROKER, default localhost)."""
import os
import random
import time

import paho.mqtt.client as mqtt

broker = os.environ.get("MQTT_BROKER", "localhost")
port = int(os.environ.get("MQTT_PORT", "1883"))
try:  # paho-mqtt >= 2.0 requires the callback API version as the first argument
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="WaterMonitor")
except AttributeError:  # paho-mqtt 1.x
    client = mqtt.Client("WaterMonitor")


def connect_mqtt():
    client.connect(broker, port)
    print(f"Connected to MQTT broker {broker}:{port}")


def publish_data(sensor_data):
    client.publish("water/sensor", sensor_data)


if __name__ == "__main__":
    connect_mqtt()
    while True:
        publish_data(f"pH: {random.uniform(6.5, 7.5):.2f}")
        time.sleep(5)
