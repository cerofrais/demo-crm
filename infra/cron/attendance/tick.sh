#!/bin/sh
# One call to the CRM's attendance tick endpoint. Also runnable by hand:
#   docker exec tre-attendance-sync-cron sh /opt/attendance/tick.sh
URL=$(cat /run/attendance/url)
SECRET=$(cat /run/attendance/secret)
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) attendance: calling the CRM"
# Generous timeout: a portal sync logs in and reads several lists.
if OUT=$(wget -q -O - -T 280 --header="X-Cron-Secret: $SECRET" --post-data="" "$URL" 2>&1); then
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) attendance: $OUT"
else
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) attendance: call failed — $OUT"
fi
