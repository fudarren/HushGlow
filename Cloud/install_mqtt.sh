#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $EUID != 0 || $# != 1 ]]; then
  echo 'Usage: sudo bash install_mqtt.sh BROKER_PUBLIC_IPV4' >&2
  exit 2
fi

public_ip=$(python3 -c 'from ipaddress import IPv4Address; import sys; print(IPv4Address(sys.argv[1]))' "$1")
source_dir=$(dirname -- "$(realpath -- "${BASH_SOURCE[0]}")")
broker_dir=/etc/mosquitto/hushglow
private_dir=/etc/hushglow-mqtt
subscriber_env=/etc/hushglow-mqtt.env
broker_conf=/etc/mosquitto/conf.d/hushglow-mqtt.conf
if [[ -e $private_dir || -e $broker_dir || -e $subscriber_env || -e $broker_conf ]]; then
  echo 'MQTT configuration already exists; refusing to replace certificates or credentials.' >&2
  exit 1
fi
systemctl is-active --quiet hushglow-telemetry
python3 -c 'from paho.mqtt.client import CallbackAPIVersion'

scratch=$(mktemp -d /tmp/hushglow-mqtt.XXXXXXXX)
trap 'rm -f -- "$scratch"/{ca.key,ca.pem,ca.srl,broker.key,broker.csr,broker.pem,extensions,passwords,subscriber.env,device-password}; rmdir -- "$scratch"' EXIT
cd "$scratch"

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 3650 \
  -subj '/CN=HushGlow MQTT Root CA' -keyout ca.key -out ca.pem \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign'
openssl req -new -newkey rsa:2048 -nodes -sha256 -subj "/CN=$public_ip" \
  -keyout broker.key -out broker.csr
cat > extensions <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:$public_ip,IP:127.0.0.1
EOF
openssl x509 -req -in broker.csr -CA ca.pem -CAkey ca.key -CAcreateserial \
  -days 365 -sha256 -extfile extensions -out broker.pem
openssl verify -purpose sslserver -verify_ip "$public_ip" -CAfile ca.pem broker.pem
openssl verify -purpose sslserver -verify_ip 127.0.0.1 -CAfile ca.pem broker.pem

device_password=$(openssl rand -hex 32)
subscriber_password=$(openssl rand -hex 32)
printf '%s\n' "$device_password" > device-password
printf 'hushglow-device:%s\nhushglow-subscriber:%s\n' "$device_password" "$subscriber_password" > passwords
mosquitto_passwd -U passwords
cat > subscriber.env <<EOF
MQTT_HOST=127.0.0.1
MQTT_PORT=8883
MQTT_CA_FILE=$broker_dir/ca.pem
MQTT_USERNAME=hushglow-subscriber
MQTT_PASSWORD=$subscriber_password
DEVICE_ID=hushglow-01
EOF

install -d -m 0700 "$private_dir"
install -m 0600 ca.key device-password "$private_dir/"
install -d -m 0755 "$broker_dir"
install -m 0644 ca.pem broker.pem "$broker_dir/"
install -m 0640 -o root -g mosquitto broker.key passwords "$broker_dir/"
install -m 0640 -o root -g mosquitto "$source_dir/hushglow-mqtt.acl" "$broker_dir/topics.acl"
install -m 0600 subscriber.env "$subscriber_env"
install -m 0644 "$source_dir/hushglow-mqtt.conf" "$broker_conf"
install -m 0644 "$source_dir/mqtt_bridge.py" /opt/hushglow/
install -m 0644 "$source_dir/hushglow-mqtt.service" /etc/systemd/system/

systemctl daemon-reload
systemctl restart mosquitto
systemctl enable --now hushglow-mqtt
