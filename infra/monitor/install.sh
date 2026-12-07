#!/bin/sh
# Installs the zotac monitor as a systemd timer. Run on zotac, from the repo:
#   sudo sh infra/monitor/install.sh
# Remove with: sudo systemctl disable --now zotac-monitor.timer && sudo rm /etc/systemd/system/zotac-monitor.*
set -eu
dir="$(cd "$(dirname "$0")" && pwd)"
install -m 644 "$dir/zotac-monitor.service" /etc/systemd/system/zotac-monitor.service
install -m 644 "$dir/zotac-monitor.timer" /etc/systemd/system/zotac-monitor.timer
systemctl daemon-reload
systemctl enable --now zotac-monitor.timer
systemctl list-timers zotac-monitor.timer --no-pager
