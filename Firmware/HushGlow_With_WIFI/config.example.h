#ifndef HUSHGLOW_CONFIG_H
#define HUSHGLOW_CONFIG_H

// ================= DEVICE CONFIGURATION =================

const char* DEVICE_ID = "hushglow-01";

// ================= WIFI CONFIGURATION =================

const bool WIFI_ENABLED = false;

const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// ================= GCP CONFIGURATION =================

const bool CLOUD_ENABLED = false;

// MQTT over TLS. Use the broker DNS name and the issuing CA in PEM format.
const char* MQTT_HOST = "";
const uint16_t MQTT_PORT = 8883;
const char* MQTT_USERNAME = "";
const char* MQTT_PASSWORD = "";
const char* MQTT_TOPIC = "hushglow/hushglow-01/telemetry";
const char* MQTT_ROOT_CA = "";

// ================= COMMUNICATION SETTINGS =================

const unsigned long TELEMETRY_INTERVAL = 1000;
const unsigned long WIFI_RETRY_INTERVAL = 15000;

#endif