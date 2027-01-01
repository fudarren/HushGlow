"""Forward one device's MQTT telemetry to the API on the same VM (paho-mqtt 2.x)."""

import json
import logging
import os
import ssl
from http.client import HTTPException
from urllib.error import URLError
from urllib.request import Request, urlopen

import paho.mqtt.client as mqtt

from telemetry_server import DEVICE_ID, MAX_BODY_BYTES


def on_connect(client, topic, flags, reason_code, properties):
    if reason_code.is_failure:
        logging.error("Broker refused connection: %s", reason_code)
        return
    client.subscribe(topic, qos=0)


def on_subscribe(client, topic, mid, reasons, properties):
    if any(reason.is_failure for reason in reasons):
        logging.error("Broker denied subscription to %s", topic)
    else:
        logging.info("Subscribed to %s", topic)


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    device = os.getenv("DEVICE_ID", "hushglow-01")
    if not DEVICE_ID.fullmatch(device):
        raise ValueError("Invalid DEVICE_ID")
    topic = os.getenv("MQTT_TOPIC", f"hushglow/{device}/telemetry")

    def on_message(client, expected_topic, message):
        if message.topic != expected_topic or message.retain or len(message.payload) > MAX_BODY_BYTES:
            return
        try:
            snapshot = json.loads(message.payload)
            if not isinstance(snapshot, dict) or snapshot.get("device_id") != device:
                logging.warning("Skipped reading with unexpected device ID")
                return
            request = Request("http://127.0.0.1:8080/api/telemetry", data=message.payload,
                              headers={"Content-Type": "application/json"})
            with urlopen(request, timeout=2) as response:
                if response.status != 204:
                    logging.error("Unexpected telemetry API status %d", response.status)
        except (ValueError, RecursionError, URLError, OSError, HTTPException) as error:
            logging.warning("Skipped reading: %s", error)

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, userdata=topic)
    client.username_pw_set(os.environ["MQTT_USERNAME"], os.environ["MQTT_PASSWORD"])
    client.tls_set_context(ssl.create_default_context(cafile=os.getenv("MQTT_CA_FILE") or None))
    client.on_connect = on_connect
    client.on_subscribe = on_subscribe
    client.on_message = on_message
    client.connect_async(os.environ["MQTT_HOST"], int(os.getenv("MQTT_PORT", "8883")))
    client.loop_forever(retry_first_connection=True)


if __name__ == "__main__":
    main()
