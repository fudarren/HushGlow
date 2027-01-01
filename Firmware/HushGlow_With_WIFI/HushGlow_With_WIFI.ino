
#include <Arduino.h>
#include <WiFi.h>
#include <atomic>
#include <time.h>
#include <mqtt_client.h>
#include "config.h"

// ================= HARDWARE CONFIGURATION =================

// IR1 -- IR2 -- LED1 -- LED2 -- LED3 -- IR3 -- IR4

const int irPins[] = {35, 14, 25, 33};
const int ledPins[] = {5, 18, 19};

const float IR_DISTANCE = 0.015;  // metres
const float LED_DISTANCE = 0.06;  // metres
const float LED_WATTS = 0.020;    // estimated, not measured

const unsigned long DEBOUNCE = 20;
const unsigned long PAIR_TIMEOUT = 5000;

// ================= SENSOR AND LED STATE =================

bool raw[4], detected[4], triggered[4];
unsigned long changedAt[4];

bool ledOn[3] = {};
unsigned long lightAt[3];

// ================= SYSTEM STATE =================

enum Phase { READY, WAIT_SECOND, WAIT_CLEAR };

struct Pair {
  int outer, inner, dir;
  Phase phase;
  int first;
  unsigned long firstAt, lastBlockedAt;
  bool entryPending, exitPending;
};

// Direction: 0 = left to right, 1 = right to left

Pair pairs[] = {
  {0, 1, 0, READY, -1, 0, 0, false, false},
  {3, 2, 1, READY, -1, 0, 0, false, false}
};

// ================= SYSTEM METRICS =================

unsigned int onRoad[2] = {};

unsigned long entries[2] = {};
unsigned long exits[2] = {};

unsigned long returns = 0;
unsigned long warnings = 0;

float pendingSpeed[2] = {};
float lastSpeed[2] = {};

unsigned long lastStatus = 0;
unsigned long lastEnergy = 0;

double energyWh = 0;
double baselineWh = 0;

// ================= WIFI STATE =================

bool wifiStarted = false;
bool wifiConnected = false;

unsigned long lastWiFiAttempt = 0;

// ================= FUNCTION DECLARATIONS =================

void processPair(Pair &p, unsigned long now);
void beginEntry(Pair &p, unsigned long travelMs,
                unsigned long now);

// ================= HELPER FUNCTIONS =================

unsigned int vehicleCount() {
  return onRoad[0] + onRoad[1];
}

unsigned int pendingEntries() {
  return pairs[0].entryPending + pairs[1].entryPending;
}

bool hasTraffic() {
  return vehicleCount() > 0 || pendingEntries() > 0;
}

void warn(const char *message) {
  warnings++;
  Serial.printf("WARNING: %s\n", message);
}

// ================= WIFI CONNECTION =================

void setupWiFi() {

  if (!WIFI_ENABLED) {
    Serial.println("WiFi disabled - standalone mode");
    return;
  }

  if (WIFI_SSID[0] == '\0' ||
      strcmp(WIFI_SSID, "YOUR_WIFI_SSID") == 0) {

    Serial.println("WiFi credentials not configured");
    return;
  }

  // WiFi.mode(WIFI_STA);
  // WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  WiFi.mode(WIFI_STA);

  WiFi.onEvent(
    [](WiFiEvent_t event, WiFiEventInfo_t info) {
      Serial.printf(
        "WiFi disconnect reason: %d\n",
        info.wifi_sta_disconnected.reason
      );
    },
    ARDUINO_EVENT_WIFI_STA_DISCONNECTED
  );

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  wifiStarted = true;
  lastWiFiAttempt = millis();

  Serial.println("Connecting to WiFi...");
}

void maintainWiFi(unsigned long now) {
  if (!wifiStarted) return;

  wl_status_t status = WiFi.status();
  bool connected = status == WL_CONNECTED;

  if (connected != wifiConnected) {
    wifiConnected = connected;

    if (wifiConnected) {
      Serial.print("WiFi connected | IP: ");
      Serial.println(WiFi.localIP());
    } else {
      Serial.println("WiFi disconnected");
    }
  }

  if (!wifiConnected &&
      now - lastWiFiAttempt >= WIFI_RETRY_INTERVAL) {

    lastWiFiAttempt = now;

    Serial.printf("WiFi status: %d\n", status);
    Serial.println("Reconnecting to WiFi...");

    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
}

// ================= SENSOR PROCESSING =================

void readSensors(unsigned long now) {

  for (int i = 0; i < 4; i++) {

    triggered[i] = false;

    bool value = digitalRead(irPins[i]) == LOW;

    if (value != raw[i]) {

      raw[i] = value;
      changedAt[i] = now;
    }

    if (now - changedAt[i] >= DEBOUNCE &&
        raw[i] != detected[i]) {

      detected[i] = raw[i];
      triggered[i] = detected[i];

      if (triggered[i]) {
        Serial.printf("IR%d triggered\n", i + 1);
      }
    }
  }
}

// ================= ENTRY DETECTION =================

void beginEntry(Pair &p, unsigned long travelMs,
                unsigned long now) {

  bool wasEmpty = !hasTraffic();

  int dir = p.dir;

  float speed = IR_DISTANCE * 1000.0 / travelMs;

  unsigned long step = constrain(
    LED_DISTANCE / speed * 1000.0,
    250.0,
    2000.0
  );

  p.entryPending = true;
  pendingSpeed[dir] = speed;

  for (int i = 0; i < 3; i++) {

    int order = dir == 0 ? i : 2 - i;

    unsigned long due = now + order * step;

    // A new vehicle may advance activation, never delay it.
    if (wasEmpty ||
        (!ledOn[i] && (int32_t)(due - lightAt[i]) < 0)) {

      lightAt[i] = due;
    }
  }

  Serial.printf(
    "ENTRY PENDING | %s | Speed: %.3f m/s | Step: %lu ms\n",
    dir == 0 ? "LEFT -> RIGHT" : "RIGHT -> LEFT",
    speed,
    step
  );
}

void registerEntry(int dir) {

  onRoad[dir]++;
  entries[dir]++;

  lastSpeed[dir] = pendingSpeed[dir];

  Serial.printf(
    "ENTRY CONFIRMED | Vehicles: %u\n",
    vehicleCount()
  );
}

// ================= EXIT DETECTION =================

void registerExit(int dir) {

  if (onRoad[dir] > 0) {

    onRoad[dir]--;
    exits[dir]++;

  } else if (onRoad[1 - dir] > 0) {

    onRoad[1 - dir]--;
    returns++;

    Serial.println("Possible U-turn / return");

  } else {

    warn("Unmatched exit ignored");
    return;
  }

  Serial.printf(
    "EXIT | Vehicles remaining: %u\n",
    vehicleCount()
  );
}

// ================= DIRECTION PROCESSING =================

void processPair(Pair &p, unsigned long now) {

  bool a = triggered[p.outer];
  bool b = triggered[p.inner];

  bool clear =
    !detected[p.outer] &&
    !detected[p.inner] &&
    !raw[p.outer] &&
    !raw[p.inner];

  // Confirm entry when the inner sensor clears.
  if (p.entryPending &&
      !detected[p.inner] &&
      !raw[p.inner]) {

    registerEntry(p.dir);
    p.entryPending = false;
  }

  // Confirm exit when the outer sensor clears.
  if (p.exitPending &&
      !detected[p.outer] &&
      !raw[p.outer]) {

    registerExit(1 - p.dir);
    p.exitPending = false;
  }

  // Recover from invalid sequences.
  if (p.phase == WAIT_CLEAR) {

    if (clear) p.phase = READY;
    return;
  }

  // Keep waiting during congestion.
  if (!clear) {
    p.lastBlockedAt = now;
  }

  if (p.phase == READY) {

    if (!a && !b) return;

    if (a && b) {

      warn("Simultaneous detection cancelled");
      p.phase = WAIT_CLEAR;
      return;
    }

    p.first = a ? p.outer : p.inner;
    p.firstAt = changedAt[p.first];
    p.lastBlockedAt = now;
    p.phase = WAIT_SECOND;

    return;
  }

  int second = p.first == p.outer
             ? p.inner
             : p.outer;

  if (triggered[p.first]) {

    warn("Repeated IR detection cancelled");
    p.phase = WAIT_CLEAR;

  } else if (triggered[second]) {

    unsigned long travelMs =
      changedAt[second] - p.firstAt;

    if (travelMs == 0) {

      warn("Invalid timing cancelled");
      p.phase = WAIT_CLEAR;
      return;
    }

    if (p.first == p.outer) {

      beginEntry(p, travelMs, now);

    } else {

      p.exitPending = true;
    }

    p.phase = READY;

  } else if (clear &&
             now - p.lastBlockedAt >= PAIR_TIMEOUT) {

    warn("Incomplete detection cancelled");
    p.phase = READY;
  }
}

// ================= LIGHTING CONTROL =================

void updateLights(unsigned long now) {

  for (int i = 0; i < 3; i++) {

    if (!hasTraffic()) {

      ledOn[i] = false;

    } else if ((int32_t)(now - lightAt[i]) >= 0) {

      ledOn[i] = true;
    }

    digitalWrite(
      ledPins[i],
      ledOn[i] ? HIGH : LOW
    );
  }
}

// ================= ENERGY MONITORING =================

void updateEnergy(unsigned long now) {

  double hours = (now - lastEnergy) / 3600000.0;

  int activeLights =
    ledOn[0] + ledOn[1] + ledOn[2];

  energyWh += activeLights * LED_WATTS * hours;

  baselineWh += 3 * LED_WATTS * hours;

  lastEnergy = now;
}

double energySavings() {

  return baselineWh > 0
    ? 100.0 * (1.0 - energyWh / baselineWh)
    : 0;
}

// ================= TELEMETRY =================

bool buildTelemetry(char *payload, size_t size,
                    unsigned long now) {

  int activeLights =
    ledOn[0] + ledOn[1] + ledOn[2];

  int length = snprintf(
    payload,
    size,
    "{"
      "\"device_id\":\"%s\","
      "\"uptime_ms\":%lu,"
      "\"wifi_connected\":%s,"
      "\"ir1\":%d,"
      "\"ir2\":%d,"
      "\"ir3\":%d,"
      "\"ir4\":%d,"
      "\"led1\":%d,"
      "\"led2\":%d,"
      "\"led3\":%d,"
      "\"active_lights\":%d,"
      "\"vehicles_on_road\":%u,"
      "\"pending_entries\":%u,"
      "\"vehicles_ltr\":%u,"
      "\"vehicles_rtl\":%u,"
      "\"entries_ltr\":%lu,"
      "\"entries_rtl\":%lu,"
      "\"exits_ltr\":%lu,"
      "\"exits_rtl\":%lu,"
      "\"total_entries\":%lu,"
      "\"total_exits\":%lu,"
      "\"returns\":%lu,"
      "\"warnings\":%lu,"
      "\"last_speed_ltr_mps\":%.4f,"
      "\"last_speed_rtl_mps\":%.4f,"
      "\"power_w\":%.4f,"
      "\"energy_wh\":%.8f,"
      "\"baseline_wh\":%.8f,"
      "\"savings_percent\":%.2f"
    "}",

    DEVICE_ID,
    now,
    wifiConnected ? "true" : "false",

    detected[0], detected[1],
    detected[2], detected[3],

    ledOn[0], ledOn[1], ledOn[2],

    activeLights,

    vehicleCount(),
    pendingEntries(),

    onRoad[0], onRoad[1],
    entries[0], entries[1],
    exits[0], exits[1],

    entries[0] + entries[1],
    exits[0] + exits[1],

    returns,
    warnings,

    lastSpeed[0],
    lastSpeed[1],

    activeLights * LED_WATTS,
    energyWh,
    baselineWh,
    energySavings()
  );

  return length >= 0 && (size_t)length < size;
}

// ================= MQTT TELEMETRY =================

esp_mqtt_client_handle_t mqttClient = nullptr;
std::atomic<bool> mqttConnected{false};

void onMqttEvent(void *, esp_event_base_t, int32_t eventId, void *) {
  if (eventId == MQTT_EVENT_CONNECTED || eventId == MQTT_EVENT_DISCONNECTED) {
    mqttConnected = eventId == MQTT_EVENT_CONNECTED;
    Serial.println(mqttConnected ? "MQTT connected" : "MQTT disconnected");
  }
}

void maintainMqtt(unsigned long now) {
  if (!CLOUD_ENABLED || !wifiConnected || mqttClient) return;
  static bool configured = MQTT_HOST[0] && MQTT_PORT && MQTT_USERNAME[0] &&
                           MQTT_PASSWORD[0] && MQTT_ROOT_CA[0] && MQTT_TOPIC[0];
  if (!configured) {
    static bool reported = false;
    if (!reported) Serial.println("MQTT settings missing in config.h");
    reported = true;
    return;
  }

  static bool clockStarted = false;
  if (!clockStarted) {
    configTime(0, 0, "time.google.com", "pool.ntp.org");
    Serial.println("MQTT waiting for network time for TLS");
    clockStarted = true;
  }
  if (time(nullptr) < 1704067200) return;  // Clock still near its reset value.

  static unsigned long lastAttempt = 0;
  if (lastAttempt && now - lastAttempt < WIFI_RETRY_INTERVAL) return;
  lastAttempt = now;
  esp_mqtt_client_config_t config{};
  config.broker.address.hostname = MQTT_HOST;
  config.broker.address.port = MQTT_PORT;
  config.broker.address.transport = MQTT_TRANSPORT_OVER_SSL;
  config.broker.verification.certificate = MQTT_ROOT_CA;
  config.credentials.client_id = DEVICE_ID;
  config.credentials.username = MQTT_USERNAME;
  config.credentials.authentication.password = MQTT_PASSWORD;
  config.session.protocol_ver = MQTT_PROTOCOL_V_3_1_1;
  config.outbox.limit = 2048;
  mqttClient = esp_mqtt_client_init(&config);
  if (mqttClient &&
      esp_mqtt_client_register_event(mqttClient, MQTT_EVENT_ANY, onMqttEvent, nullptr) == ESP_OK &&
      esp_mqtt_client_start(mqttClient) == ESP_OK) return;
  if (mqttClient) esp_mqtt_client_destroy(mqttClient);
  mqttClient = nullptr;
  Serial.println("MQTT startup failed, will retry");
}

void publishToCloud(const char *payload) {
  if (!mqttConnected || !wifiConnected) return;
  // The MQTT task handles socket I/O and reconnects outside the sensor loop.
  if (esp_mqtt_client_enqueue(mqttClient, MQTT_TOPIC, payload, 0, 0, 0, true) < 0) {
    Serial.println("MQTT skipped snapshot: send queue unavailable");
  }
}

void sendTelemetry(unsigned long now) {

  char payload[768];

  if (!buildTelemetry(payload, sizeof(payload), now)) {

    warn("Telemetry buffer exceeded");
    return;
  }

  // Local monitoring.
  Serial.println(payload);

  publishToCloud(payload);
}

// ================= SETUP =================

void setup() {

  Serial.begin(115200);

  for (int i = 0; i < 3; i++) {

    pinMode(ledPins[i], OUTPUT);
    digitalWrite(ledPins[i], LOW);
  }

  for (int i = 0; i < 4; i++) {

    pinMode(irPins[i], INPUT);

    raw[i] = detected[i] =
      digitalRead(irPins[i]) == LOW;

    changedAt[i] = millis();
  }

  for (int i = 0; i < 2; i++) {

    if (detected[pairs[i].outer] ||
        detected[pairs[i].inner]) {

      pairs[i].phase = WAIT_CLEAR;
    }
  }

  lastEnergy = lastStatus = millis();

  setupWiFi();

  Serial.println("HushGlow system ready");
}

// ================= MAIN LOOP =================

void loop() {

  unsigned long now = millis();

  updateEnergy(now);

  readSensors(now);

  processPair(pairs[0], now);
  processPair(pairs[1], now);

  updateLights(now);

  maintainWiFi(now);
  maintainMqtt(now);

  if (now - lastStatus >= TELEMETRY_INTERVAL) {

    lastStatus = now;

    sendTelemetry(now);
  }

  delay(2);
}
