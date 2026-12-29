#!/bin/sh
# Alertmanager does not read its settings from the environment, so this writes them down first.
set -eu
umask 077
# A quote inside a quoted YAML value is written twice.
quoted() { printf "'%s'" "$(printf %s "$1" | sed "s/'/''/g")"; }
{
  echo 'route:'
  echo "  receiver: $([ -n "$ALERT_EMAIL" ] && echo mail || echo nobody)"
  echo '  group_by: [alertname]'
  echo '  group_wait: 1m'
  echo '  repeat_interval: 12h'
  echo 'receivers:'
  echo '  - name: nobody'
  if [ -n "$ALERT_EMAIL" ]; then
    echo '  - name: mail'
    echo '    email_configs:'
    echo "      - to: $(quoted "$ALERT_EMAIL")"
    echo "        from: $(quoted "$MAIL_FROM")"
    echo "        smarthost: $(quoted "$ALERT_SMTP_HOST")"
    echo "        require_tls: $ALERT_SMTP_TLS"
    echo '        send_resolved: true'
    if [ -n "$ALERT_SMTP_USER" ]; then
      echo "        auth_username: $(quoted "$ALERT_SMTP_USER")"
      echo "        auth_password: $(quoted "$ALERT_SMTP_PASSWORD")"
    fi
  fi
} >/tmp/alertmanager.yml
exec /bin/alertmanager --config.file=/tmp/alertmanager.yml --storage.path=/alertmanager
