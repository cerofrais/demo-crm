#!/bin/sh
# attendance-sync-cron — asks the CRM to sync TeamOffice attendance on the
# schedule set in config/teamoffice.json ("syncEveryMinutes").
#
# The interval is read here, once, at container start and turned into a
# crontab line — so changing the number is a commit and a redeploy, which
# recreates this container. Nothing else needs touching.
#
# Whether the feature is ON is not this container's business: the CRM's tick
# endpoint checks config/features.json and answers "not running" when it is
# off, so flipping the flag never needs a change here.
set -eu

if [ -z "${ATTENDANCE_CRON_SECRET:-}" ]; then
  echo "attendance-sync-cron: ATTENDANCE_CRON_SECRET is not set — refusing to start" >&2
  exit 1
fi

CONFIG="${ATTENDANCE_CONFIG:-/opt/config/teamoffice.json}"
if [ ! -r "$CONFIG" ]; then
  echo "attendance-sync-cron: cannot read $CONFIG — refusing to start" >&2
  exit 1
fi

# Pull the number out of the JSON without needing jq in the image.
MINS=$(sed -n 's/.*"syncEveryMinutes"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$CONFIG" | head -n 1)
case "$MINS" in
  ''|0) echo "attendance-sync-cron: no usable syncEveryMinutes in $CONFIG, using 60"; MINS=60 ;;
esac

# busybox cron has no "every N minutes" beyond what the fields express, so:
#   under an hour  -> */N in the minute field (N should divide 60 for even gaps)
#   whole hours    -> minute 0, */H in the hour field
#   anything else  -> rounded to whole hours, said out loud
if [ "$MINS" -lt 60 ]; then
  SCHEDULE="*/$MINS * * * *"
elif [ $((MINS % 60)) -eq 0 ]; then
  H=$((MINS / 60))
  if [ "$H" -ge 24 ]; then SCHEDULE="0 0 * * *"; else SCHEDULE="0 */$H * * *"; fi
else
  H=$(((MINS + 30) / 60))
  echo "attendance-sync-cron: $MINS minutes is not a whole number of hours; rounding to every $H hour(s)"
  SCHEDULE="0 */$H * * *"
fi

# busybox crond starts jobs with a bare environment, so hand the job its
# settings through files rather than env vars. Readable by root only.
umask 077
mkdir -p /run/attendance
printf '%s' "$ATTENDANCE_CRON_SECRET" > /run/attendance/secret
printf '%s' "${ATTENDANCE_URL:-http://nextjs:3000/api/internal/attendance/tick}" > /run/attendance/url

cat > /etc/crontabs/root <<CRON
$SCHEDULE /bin/sh /opt/attendance/tick.sh >> /proc/1/fd/1 2>&1
CRON

echo "attendance-sync-cron: will call $(cat /run/attendance/url) on schedule '$SCHEDULE' (every $MINS min)"

# One sync straight away, so a fresh deploy has data without waiting up to an
# hour for the first tick. Backgrounded: the app may still be starting, and a
# failure here must not stop the scheduler.
( sleep 45; /bin/sh /opt/attendance/tick.sh ) &

exec crond -f -l 6
