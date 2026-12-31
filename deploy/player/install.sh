#!/usr/bin/env bash
# Installs or updates the DSignOS player on Raspberry Pi OS Lite (64-bit). See
# docs/PLAYER_INSTALLATIE.md. Running it again is safe: pairing, content and settings stay.
set -euo pipefail

NODE_VERSION=24.24.0
NODE_SHA256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31

usage() {
  cat <<'TEXT'
Usage: sudo ./install.sh --server https://dsignos.example.com [options]

  --server URL     Address of DSignOS. Can be left out for an update.
  --ca FILE        Certificate of your own authority, for a server without a public certificate.
  --rotate DEGREES 0, 90, 180 or 270: how far to turn the picture, clockwise.
  --button GPIO    A button between this pin and GND. Can be given more than once.
  --sensor GPIO    A sensor that makes this pin high (3.3 V). Can be given more than once.
  --no-pins        No buttons and sensors on the pins any more.
                   Without these three, an update keeps the pins as they are.
TEXT
  exit "${1:-1}"
}

fail() {
  echo "Error: $*" >&2
  exit 1
}

# The key that each pin sends, from KEY_F13 (183) to KEY_F24 (194). The dashboard has the same list:
# PIN_KEYS in packages/contracts/src/triggers.ts.
PINS=(5 6 12 13 16 17 19 20 22 23 24 25)
pin_line() {
  local index
  for index in "${!PINS[@]}"; do
    if [ "${PINS[$index]}" = "$2" ]; then
      local wiring='active_low=1,gpio_pull=up'
      if [ "$1" = sensor ]; then wiring='active_low=0,gpio_pull=down'; fi
      echo "dtoverlay=gpio-key,gpio=$2,$wiring,label=dsignos-$2,keycode=$((183 + index))"
      return
    fi
  done
  fail "pin $2 cannot be used. Choose one of GPIO ${PINS[*]}"
}

server='' ca='' rotation='' pins='' change_pins=''
while [ $# -gt 0 ]; do
  case "$1" in
    --server | --ca | --rotate | --button | --sensor) [ $# -ge 2 ] || usage ;;&
    --server) server=$2 && shift 2 ;;
    --ca) ca=$2 && shift 2 ;;
    --rotate) rotation=$2 && shift 2 ;;
    --button | --sensor)
      line=$(pin_line "${1#--}" "$2")
      [[ $pins != *",gpio=$2,"* ]] || fail "pin $2 is given twice"
      pins+="$line"$'\n' change_pins=1
      shift 2
      ;;
    --no-pins) change_pins=1 && shift ;;
    -h | --help) usage 0 ;;
    *) usage ;;
  esac
done

[ "$(id -u)" -eq 0 ] || fail 'run this with sudo'
here=$(cd "$(dirname "$0")" && pwd)
[ -f "$here/agent/agent.mjs" ] || fail 'run this from the unpacked player package'
[ "$(uname -m)" = aarch64 ] || fail 'this needs a 64-bit system on a Raspberry Pi (aarch64)'
# The guide for the server uses the same directory. Never replace that one.
if [ -e /opt/dsignos ] && [ ! -f /opt/dsignos/agent/agent.mjs ]; then
  fail '/opt/dsignos holds something else than the player'
fi

settings=/etc/dsignos/player.env
setting() { [ ! -f "$settings" ] || sed -n "s/^$1=//p" "$settings"; }
server=${server:-$(setting DSIGNOS_SERVER)}
rotation=${rotation:-$(setting DSIGNOS_ROTATION)}
rotation=${rotation:-0}
address='^https://[][A-Za-z0-9.:-]+/?$'
[[ $server =~ $address ]] || fail '--server must be an address with https://'
[[ $rotation =~ ^(0|90|180|270)$ ]] || fail '--rotate must be 0, 90, 180 or 270'
if [ -n "$ca" ]; then
  grep -q 'BEGIN CERTIFICATE' "$ca" || fail "$ca is not a certificate in PEM format"
fi

echo '== System packages'
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
# The name differs between versions of Raspberry Pi OS.
browser=chromium
apt-cache show chromium >/dev/null 2>&1 || browser=chromium-browser
apt-get install -qy --no-install-recommends \
  cage "$browser" ca-certificates curl xz-utils procps polkitd libpam-systemd fonts-noto-core \
  v4l-utils wlr-randr dnsmasq-base

echo '== Node.js'
staging=$(mktemp -d /opt/dsignos-install.XXXXXX)
trap 'rm -rf "$staging"' EXIT
if [ "$(/opt/dsignos/node/bin/node --version 2>/dev/null || true)" = "v$NODE_VERSION" ]; then
  cp -a /opt/dsignos/node "$staging/node"
else
  archive="$staging/node.tar.xz"
  curl -fsSL --retry 3 -o "$archive" \
    "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-arm64.tar.xz"
  echo "$NODE_SHA256  $archive" | sha256sum --check --quiet || fail 'Node.js download is damaged'
  mkdir "$staging/node"
  tar -xJf "$archive" -C "$staging/node" --strip-components=1
  rm "$archive"
fi

echo '== Users and settings'
for user in dsignos-agent dsignos-screen; do
  id "$user" >/dev/null 2>&1 ||
    useradd --system --user-group --no-create-home --home-dir /nonexistent \
      --shell /usr/sbin/nologin "$user"
done
# Access to the display, the sound and the console. Raspberry Pi OS already has these groups.
for group in video render input audio; do groupadd --system --force "$group"; done
install -d -m 755 /etc/dsignos
if [ -n "$ca" ]; then install -m 644 "$ca" /etc/dsignos/ca.crt; fi
{
  echo '# Written by install.sh. Run it again to change something.'
  echo "DSIGNOS_SERVER=$server"
  echo "DSIGNOS_ROTATION=$rotation"
  echo "DSIGNOS_BROWSER=/usr/bin/$browser"
  if [ -f /etc/dsignos/ca.crt ]; then echo 'NODE_EXTRA_CA_CERTS=/etc/dsignos/ca.crt'; fi
} >"$settings.new"
chmod 644 "$settings.new"
mv "$settings.new" "$settings"

if [ -n "$change_pins" ]; then
  echo '== Buttons and sensors'
  boot=/boot/firmware/config.txt
  [ -f "$boot" ] || fail "$boot does not exist, so the pins cannot be set"
  # Everything between the two marks is ours. The rest of the file stays as it is.
  sed '/^# DSignOS pins: begin$/,/^# DSignOS pins: end$/d' "$boot" >"$boot.new"
  if [ -n "$pins" ]; then
    # The last line can lack its end.
    [ -z "$(tail -c 1 "$boot.new")" ] || echo >>"$boot.new"
    printf '# DSignOS pins: begin\n[all]\n%s# DSignOS pins: end\n' "$pins" >>"$boot.new"
  fi
  if cmp -s "$boot" "$boot.new"; then rm "$boot.new"; else mv "$boot.new" "$boot" && restart=1; fi
fi

# The radio stays off until the country is known, and each country allows other channels. A country
# that somebody chose stays as it is.
if command -v raspi-config >/dev/null && [ -z "$(raspi-config nonint get_wifi_country || true)" ]; then
  echo '== Wifi country'
  raspi-config nonint do_wifi_country BE || echo 'The country for wifi could not be set.'
fi

echo '== Player'
cp -R "$here/agent" "$here/renderer" "$staging/"
chown -R root:root "$staging"
chmod -R u=rwX,go=rX "$staging"
systemctl stop dsignos-renderer dsignos-agent 2>/dev/null || true
rm -rf /opt/dsignos.old
if [ -d /opt/dsignos ]; then mv /opt/dsignos /opt/dsignos.old; fi
mv "$staging" /opt/dsignos
trap - EXIT
rm -rf /opt/dsignos.old

install -m 644 "$here"/system/dsignos-{agent,renderer}.service /etc/systemd/system/
install -m 644 "$here/system/dsignos-screen.pam" /etc/pam.d/dsignos-screen
install -d /etc/polkit-1/rules.d
install -m 644 "$here"/system/50-dsignos-{reboot,wifi}.rules /etc/polkit-1/rules.d/
# What web pages of customers may never do. Raspberry Pi OS and Debian read this directory.
install -d /etc/chromium/policies/managed
install -m 644 "$here/system/chromium-policy.json" /etc/chromium/policies/managed/dsignos.json
# Logs survive a restart, but never fill the card.
install -d /etc/systemd/journald.conf.d /etc/systemd/system.conf.d
printf '[Journal]\nStorage=persistent\nSystemMaxUse=100M\n' >/etc/systemd/journald.conf.d/dsignos.conf
# The hardware restarts the device when the whole system hangs.
printf '[Manager]\nRuntimeWatchdogSec=15\n' >/etc/systemd/system.conf.d/dsignos.conf

echo '== Start'
systemctl daemon-reload
systemctl restart systemd-journald
systemctl set-default multi-user.target >/dev/null
systemctl disable --now getty@tty1.service >/dev/null 2>&1 || true
systemctl enable dsignos-agent dsignos-renderer
systemctl restart dsignos-agent dsignos-renderer
echo
echo 'Done. The screen shows a code: enter it in the dashboard, at the player of this screen.'
if [ -n "${restart:-}" ]; then echo 'Restart the device for the buttons and sensors: sudo reboot'; fi
echo 'Logs: journalctl -t dsignos-agent -t dsignos-renderer -f'
