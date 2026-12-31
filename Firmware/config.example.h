#ifndef HUSHGLOW_CONFIG_H
#define HUSHGLOW_CONFIG_H

// ================= DEVICE CONFIGURATION =================

const char* DEVICE_ID = "hushglow-01";

// ================= WIFI CONFIGURATION =================

const bool WIFI_ENABLED = false;

const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// ================= GCP CONFIGURATION =================

// Reserved for future GCP integration.
const bool CLOUD_ENABLED = false;

const char* CLOUD_ENDPOINT = "YOUR_HTTPS_ENDPOINT";
const char* CLOUD_DEVICE_TOKEN = "YOUR_DEVICE_TOKEN";

// Trusted TLS certificate, if required by the implementation.
const char* CLOUD_ROOT_CA = "";

// ================= COMMUNICATION SETTINGS =================

const unsigned long TELEMETRY_INTERVAL = 1000;
const unsigned long WIFI_RETRY_INTERVAL = 15000;

#endif