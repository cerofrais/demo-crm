#!/usr/bin/env python3
"""
zotac-monitor — emails ceo@trewellness.in when the production box misbehaves.

Runs on zotac itself, once an hour, from a systemd timer (see install.sh).
It watches the things that have actually bitten us:

  * GPU      nvidia-smi fails, the kernel logged "fallen off the bus" (Xid 79), or it
             logged a hang / bus fault (Xid 8, 32, ... or "GPU is probably locked").
             The last is the quiet one: nvidia-smi still answers while the card does
             no work. On 8 Nov the model ran on the CPU for a day; on 12 Nov the card
             hung for 19 hours before anyone knew.
  * Load     sustained high CPU load (the fan noise). The mail names the process.
  * Services any container with a restart policy that is not running / is unhealthy.
  * CRM      http://localhost:3000/api/health not answering 200.
  * Disk, memory, temperature.
  * Restart  after the box comes back from a reboot or power cut, a "was offline
             from ... to ..." mail. A box cannot announce its own death, so this is
             the closest a zotac-only monitor can get to "zotac was down".

Each problem mails once when it starts, once more every REMIND_EVERY_S while it
lasts, and once when it clears. Mail goes out over the CRM's own SMTP settings
(the Sales mailbox's SALES_SMTP_* login in .env), directly — not through the CRM — so an alert
still leaves when the CRM is the thing that is broken.

  zotac_monitor.py                 one check, mail on change
  zotac_monitor.py --dry-run       print what it sees and what it would send
  zotac_monitor.py --test-email    send a test mail and exit

Python 3 standard library only. The decision logic is `evaluate()`, a pure
function with tests in test_zotac_monitor.py.
"""
from __future__ import annotations

import json
import os
import shutil
import smtplib
import socket
import ssl
import subprocess
import sys
import time
import urllib.request
from email.message import EmailMessage
from pathlib import Path

RECIPIENT = os.environ.get("ZOTAC_MONITOR_TO", "ceo@trewellness.in")
HERE = Path(__file__).resolve().parent
ENV_FILE = Path(os.environ.get("ZOTAC_MONITOR_ENV", HERE.parent.parent / ".env"))
STATE_FILE = Path(os.environ.get("ZOTAC_MONITOR_STATE", Path.home() / ".local/state/zotac-monitor/state.json"))

# Minutes between checks. Must match the timer (zotac-monitor.timer). The
# "sustained" rules below are written in minutes and turned into a number of
# consecutive checks, so changing the timer only means changing this.
INTERVAL_MIN = int(os.environ.get("ZOTAC_MONITOR_INTERVAL_MIN", "60"))

def _runs(minutes: int) -> int:
    return max(1, -(-minutes // INTERVAL_MIN))

REMIND_EVERY_S = 6 * 3600       # re-mail a problem that is still there
LOAD_FRACTION = 0.80            # load per core that counts as "high"
LOAD_RUNS = _runs(8)            # ... held for ~8 minutes
CRM_RUNS = _runs(4)             # health URL failing for ~4 minutes
CRM_RETRIES = 3                 # within one check, tried this many times 15 s apart
SETTLE_AFTER_BOOT_S = 300       # containers / CRM need a few minutes after boot
DISK_PCT = 85
MEM_AVAILABLE_MIN_MB = 1500
CPU_TEMP_C = 90
GPU_TEMP_C = 85

# Kernel "NVRM: Xid" codes that mean the card or its PCI-E link is unreliable
# until a power cycle. Codes that an application can cause on its own (13, 31,
# 43, 45) are deliberately left out: they are not the card failing.
#
# Xid 8 is here because it is exactly what the box did on 12 Nov: nvidia-smi still
# answered and nothing said "fallen off the bus", yet the GPU had stopped
# processing — 2,700+ Xid 8 lines and every AI call failing, for 19 hours, with
# no alert.
GPU_FAULT_XIDS = {
    8: "GPU stopped processing (hung)",
    32: "corrupted command stream / PCI-E bus error",
    61: "GPU microcontroller halted",
    62: "GPU microcontroller halted",
    79: "GPU fell off the PCI-E bus",
    119: "GPU firmware (GSP) timed out",
    120: "GPU firmware (GSP) error",
    154: "GPU needs a power cycle",
}
GPU_LOG_PATTERN = r"NVRM: Xid|probably locked|FATAL_ERROR_DETECTED|fallen off the bus"


# --------------------------------------------------------------------------- #
# Reading the machine
# --------------------------------------------------------------------------- #
def run(cmd: list[str], timeout: int = 20) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return p.returncode, (p.stdout + p.stderr).strip()
    except Exception as e:  # missing binary, timeout
        return 127, str(e)


def http(url: str, timeout: int = 8) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status, r.read(4000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception as e:
        return 0, str(e)


def parse_gpu_faults(klog: str) -> dict:
    """Digest this boot's NVIDIA kernel lines (journalctl -k -o short-iso).

    Pure — the journal is read elsewhere. Returns:
      codes       {xid: how many times}
      first, last timestamp of the first / last Xid line ("" if none)
      locked      the driver's watchdog said "GPU is probably locked"
      pcie_fatal  the driver saw a fatal PCI-E error
      fell_off    "GPU has fallen off the bus"
    """
    import re
    out = {"codes": {}, "first": "", "last": "", "locked": False, "pcie_fatal": False, "fell_off": False}
    for line in klog.splitlines():
        m = re.search(r"Xid \(PCI:[0-9A-Fa-f:.]+\): (\d+)", line)
        if m:
            code = int(m.group(1))
            out["codes"][code] = out["codes"].get(code, 0) + 1
            ts = line.split(None, 1)[0]
            out["first"] = out["first"] or ts
            out["last"] = ts
        if "probably locked" in line:
            out["locked"] = True
        if "FATAL_ERROR_DETECTED" in line:
            out["pcie_fatal"] = True
        if "fallen off the bus" in line:
            out["fell_off"] = True
    return out


def snapshot() -> dict:
    now = time.time()
    up = float(Path("/proc/uptime").read_text().split()[0])
    load1, load5, load15 = (float(x) for x in Path("/proc/loadavg").read_text().split()[:3])

    rc, out = run(["nvidia-smi", "--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total",
                   "--format=csv,noheader,nounits"], timeout=20)
    gpu = {"ok": rc == 0, "error": "" if rc == 0 else out.splitlines()[0][:200] if out else "no output"}
    if rc == 0 and out:
        name, temp, util, used, total = [x.strip() for x in out.splitlines()[0].split(",")]
        gpu.update(name=name, temp_c=float(temp), util=float(util), mem_used_mb=float(used), mem_total_mb=float(total))
    # The whole boot, not just the last hour: a card that has hung stays unreliable
    # until it is power-cycled, so the alert should stay up until the next boot.
    _, klog = run(["journalctl", "-k", "-b", "--no-pager", "-o", "short-iso", "-g", GPU_LOG_PATTERN], timeout=30)
    faults = parse_gpu_faults(klog)
    gpu["faults"] = faults
    gpu["fell_off_bus"] = faults["fell_off"] or 79 in faults["codes"]

    containers = []
    _, ids = run(["docker", "ps", "-a", "-q"])
    if ids:
        fmt = "{{.Name}}|{{.State.Status}}|{{.HostConfig.RestartPolicy.Name}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}"
        _, rows = run(["docker", "inspect", "-f", fmt] + ids.split())
        for line in rows.splitlines():
            parts = line.strip().lstrip("/").split("|")
            if len(parts) == 4:
                containers.append({"name": parts[0], "state": parts[1], "policy": parts[2], "health": parts[3]})

    code = 0
    for attempt in range(CRM_RETRIES):  # a single hourly look must not trip on one slow answer
        code, _ = http("http://localhost:3000/api/health")
        if code == 200:
            break
        if attempt < CRM_RETRIES - 1:
            time.sleep(15)

    _, ps = run(["ps", "-eo", "pcpu,comm", "--sort=-pcpu", "--no-headers"])
    top = [" ".join(l.split(None, 1)) for l in ps.splitlines()[:3]]

    ollama = {}
    c, body = http("http://localhost:11434/api/ps", timeout=4)
    if c == 200:
        try:
            ollama = {m["name"]: {"vram": m.get("size_vram", 0), "size": m.get("size", 0)} for m in json.loads(body).get("models", [])}
        except Exception:
            pass

    temps = []
    for z in Path("/sys/class/thermal").glob("thermal_zone*"):
        try:
            temps.append(int((z / "temp").read_text()) / 1000)
        except Exception:
            pass

    du = shutil.disk_usage("/")
    mem_avail_mb = 0.0
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            mem_avail_mb = int(line.split()[1]) / 1024

    return {
        "now": now, "boot_time": now - up, "uptime_s": up,
        "cores": os.cpu_count() or 1, "load1": load1, "load5": load5, "load15": load15,
        "gpu": gpu, "containers": containers, "crm_status": code, "top": top, "ollama": ollama,
        "cpu_temp_c": max(temps) if temps else None,
        "disk_pct": round(du.used / du.total * 100, 1), "mem_available_mb": round(mem_avail_mb),
    }


# --------------------------------------------------------------------------- #
# Deciding what is wrong — pure, no I/O
# --------------------------------------------------------------------------- #
def evaluate(snap: dict, counters: dict) -> tuple[dict, dict]:
    """Returns (issues, counters). issues: key -> {title, detail}."""
    issues: dict[str, dict] = {}
    c = dict(counters)
    settled = snap["uptime_s"] > SETTLE_AFTER_BOOT_S
    gpu = snap["gpu"]

    faults = gpu.get("faults") or {}
    serious = {code: n for code, n in (faults.get("codes") or {}).items() if code in GPU_FAULT_XIDS}
    hung = bool(serious) or bool(faults.get("locked")) or bool(faults.get("pcie_fatal"))

    if not gpu["ok"] or gpu.get("fell_off_bus"):
        why = "the kernel logged \"GPU has fallen off the bus\"" if gpu.get("fell_off_bus") else f"nvidia-smi failed: {gpu['error']}"
        cpu_models = [n for n, m in snap["ollama"].items() if m["vram"] == 0]
        extra = f" Ollama has {', '.join(cpu_models)} loaded on the CPU." if cpu_models else ""
        issues["gpu"] = {
            "title": "GPU not available",
            "detail": f"{why}.{extra} AI work now runs on the CPU (loud fans). Do a full power cycle (shut down, unplug "
                      "for about 30 seconds) — a plain reboot has hung on this box. If it repeats, check the card's "
                      "power cable and seating.",
        }
    elif hung:
        # nvidia-smi still answers, so this is the quiet failure: the card is
        # there but has stopped doing work.
        lines = [f"Xid {code} x{n} ({GPU_FAULT_XIDS[code]})" for code, n in sorted(serious.items())]
        if faults.get("pcie_fatal"):
            lines.append("a fatal PCI-E error")
        if faults.get("locked"):
            lines.append("the driver watchdog reporting \"GPU is probably locked\"")
        since = f" First seen {faults['first']}, latest {faults['last']}." if faults.get("first") else ""
        issues["gpu"] = {
            "title": "GPU hung or faulting",
            "detail": f"nvidia-smi still answers, but the kernel logged {'; '.join(lines)}.{since} The card has stopped "
                      "doing work, so AI jobs fail or stall. Set AI_PIPELINE_ENABLED=false, then do a full power cycle "
                      "(shut down, unplug for about 30 seconds) — a plain reboot has hung on this box. If it repeats, "
                      "check the card's power cable and seating.",
        }
    elif gpu.get("temp_c", 0) >= GPU_TEMP_C:
        issues["gpu-hot"] = {"title": f"GPU hot ({gpu['temp_c']:.0f}°C)", "detail": f"GPU is at {gpu['temp_c']:.0f}°C, utilisation {gpu['util']:.0f}%."}

    # With checks minutes apart, one 5-minute reading can be a passing spike (a
    # build, a backup). Past a 5-minute interval, require the 15-minute average
    # to agree, which is what "sustained" means when we only look once an hour.
    load = snap["load5"] if INTERVAL_MIN <= 5 else min(snap["load5"], snap["load15"])
    high = load > snap["cores"] * LOAD_FRACTION
    c["load"] = c.get("load", 0) + 1 if high else 0
    if c["load"] >= LOAD_RUNS:
        vram = ", ".join(f"{n} ({'GPU' if m['vram'] else 'CPU only'})" for n, m in snap["ollama"].items()) or "none"
        issues["load"] = {
            "title": f"High CPU load ({load:.1f} on {snap['cores']} cores)",
            "detail": f"5-min load {snap['load5']:.1f}, 15-min {snap['load15']:.1f}, "
                      f"Busiest: {'; '.join(snap['top'])}. Ollama models loaded: {vram}.",
        }

    if settled:
        for ct in snap["containers"]:
            if ct["policy"] in ("", "no"):
                continue  # one-shot containers (minio-init etc.) are meant to exit
            if ct["state"] != "running":
                issues[f"container:{ct['name']}"] = {"title": f"Container {ct['name']} is {ct['state']}",
                                                     "detail": f"{ct['name']} should always be running (restart policy {ct['policy']}) but is {ct['state']}."}
            elif ct["health"] == "unhealthy":
                issues[f"container:{ct['name']}"] = {"title": f"Container {ct['name']} is unhealthy", "detail": "Its health check is failing."}

        c["crm"] = c.get("crm", 0) + 1 if snap["crm_status"] != 200 else 0
        if c["crm"] >= CRM_RUNS:
            issues["crm"] = {"title": "CRM health check failing",
                             "detail": f"http://localhost:3000/api/health returned {snap['crm_status'] or 'no answer'} on {CRM_RETRIES} tries just now."}
    else:
        c["crm"] = 0

    if snap["disk_pct"] >= DISK_PCT:
        issues["disk"] = {"title": f"Disk {snap['disk_pct']:.0f}% full", "detail": "The root disk is above the 85% threshold."}
    if snap["mem_available_mb"] < MEM_AVAILABLE_MIN_MB:
        issues["memory"] = {"title": "Low memory", "detail": f"Only {snap['mem_available_mb']} MB available."}
    if snap["cpu_temp_c"] is not None and snap["cpu_temp_c"] >= CPU_TEMP_C:
        issues["cpu-hot"] = {"title": f"CPU hot ({snap['cpu_temp_c']:.0f}°C)", "detail": "A CPU thermal sensor is at or above 90°C."}
    return issues, c


def plan_mail(issues: dict, state: dict, now: float, snap: dict) -> tuple[list[dict], dict]:
    """What to send now. Returns (mails, new_state). State only records a
    problem as notified once `confirm_sent` is applied by the caller."""
    mails: list[dict] = []
    known = state.get("issues", {})
    new_known: dict = {}

    for key, iss in issues.items():
        prev = known.get(key)
        if prev is None:
            mails.append({"kind": "problem", "key": key, **iss})
            new_known[key] = {"first_seen": now, "notified_at": None, **iss}
        else:
            new_known[key] = {**prev, **iss}
            last = prev.get("notified_at")
            if last is None or now - last >= REMIND_EVERY_S:
                mails.append({"kind": "problem" if last is None else "reminder", "key": key, **iss})
    for key, prev in known.items():
        if key not in issues and prev.get("notified_at") is not None:
            mails.append({"kind": "resolved", "key": key, "title": prev["title"],
                          "detail": f"Cleared after about {int((now - prev['first_seen']) / 60)} minutes."})

    # A restart: boot time moved since the last check.
    last_boot = state.get("boot_time")
    if last_boot is not None and snap["boot_time"] - last_boot > 120 and state.get("last_seen"):
        mails.append({"kind": "restart", "key": "restart", "title": "zotac restarted",
                      "detail": "", "last_seen": state["last_seen"], "booted_at": snap["boot_time"]})
    return mails, new_known


# --------------------------------------------------------------------------- #
# Mail
# --------------------------------------------------------------------------- #
def load_env(path: Path) -> dict:
    env: dict = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if not line.strip() or line.lstrip().startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            else:
                v = v.split(" #")[0].strip()
            env[k.strip()] = v
    return env


def fmt_ts(t: float) -> str:
    return time.strftime("%a %d %b %Y, %H:%M", time.localtime(t))


def send_mail(subject: str, body: str) -> None:
    env = load_env(ENV_FILE)
    # The plain SMTP_* settings point at MailHog (localhost:1025, a dev sink that
    # delivers nothing), so use the Sales mailbox's real SMTP login and send as it.
    # Gmail only accepts the account's own address as From.
    prefix = "SALES_" if env.get("SALES_SMTP_HOST") and env.get("SALES_SMTP_USER") and env.get("SALES_SMTP_PASS") else ""
    host, port = env.get(f"{prefix}SMTP_HOST"), int(env.get(f"{prefix}SMTP_PORT") or 587)
    user, pw = env.get(f"{prefix}SMTP_USER"), env.get(f"{prefix}SMTP_PASS")
    sender = user if prefix else (env.get("EMAIL_FROM") or user)
    if not (host and sender):
        raise RuntimeError("no usable SMTP settings in .env (SALES_SMTP_* or SMTP_*)")
    if host in ("localhost", "127.0.0.1", "mailhog"):
        raise RuntimeError("SMTP points at MailHog, which delivers nothing — set SALES_SMTP_* in .env")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = sender, RECIPIENT, f"[zotac] {subject}"
    msg.set_content(body)
    ctx = ssl.create_default_context()
    if (env.get("SMTP_SECURE") or "").lower() in ("1", "true", "yes") or port == 465:
        s = smtplib.SMTP_SSL(host, port, timeout=30, context=ctx)
    else:
        s = smtplib.SMTP(host, port, timeout=30)
        s.starttls(context=ctx)
    with s:
        if user and pw:
            s.login(user, pw)
        s.send_message(msg)


def gpu_label(g: dict) -> str:
    if not g["ok"]:
        return "MISSING"
    f = g.get("faults") or {}
    if g.get("fell_off_bus") or f.get("locked") or f.get("pcie_fatal") or any(c in GPU_FAULT_XIDS for c in f.get("codes", {})):
        return "FAULTING"
    return "ok"


def render(mail: dict, snap: dict) -> tuple[str, str]:
    host = socket.gethostname()
    if mail["kind"] == "restart":
        gap = mail["booted_at"] - mail["last_seen"]
        subject = f"zotac restarted — offline about {int(gap / 60)} min"
        body = (f"{host} came back up.\n\nLast seen running:  {fmt_ts(mail['last_seen'])}\n"
                f"Booted:             {fmt_ts(mail['booted_at'])}\n"
                f"Offline for about:  {int(gap / 60)} minutes (from the last hourly check to boot, so it may have been up to an hour longer)\n\n"
                "While it was down the CRM could not receive anything. WhatsApp, email and Meta lead ads normally catch up on their own; "
                "phone-call events and website-form posts may not — check those for the gap above.\n")
        return subject, body
    tag = {"problem": "PROBLEM", "reminder": "STILL WRONG", "resolved": "RESOLVED"}[mail["kind"]]
    subject = f"{tag}: {mail['title']}"
    body = f"{mail['title']}\n\n{mail['detail']}\n\n— {host}, {fmt_ts(time.time())}\n"
    if mail["kind"] != "resolved":
        g = snap["gpu"]
        body += (f"\nSnapshot: load {snap['load1']:.1f}/{snap['load5']:.1f}/{snap['load15']:.1f} on {snap['cores']} cores · "
                 f"GPU {gpu_label(g)} · CRM health {snap['crm_status']} · disk {snap['disk_pct']}% · "
                 f"free memory {snap['mem_available_mb']} MB\n")
    return subject, body


# --------------------------------------------------------------------------- #
def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except Exception:
        return {}


def save_state(state: dict) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    tmp.replace(STATE_FILE)


def main(argv: list[str]) -> int:
    if "--test-email" in argv:
        send_mail("test alert", f"This is a test from the zotac monitor on {socket.gethostname()}.\nIf you can read this, alerts reach you.\n")
        print(f"test mail sent to {RECIPIENT}")
        return 0

    dry = "--dry-run" in argv
    state = load_state()
    snap = snapshot()
    issues, counters = evaluate(snap, state.get("counters", {}))
    mails, known = plan_mail(issues, state, snap["now"], snap)

    if dry:
        print(json.dumps({k: v for k, v in snap.items() if k != "containers"}, indent=2, default=str))
        print(f"containers: {len(snap['containers'])} ({sum(1 for c in snap['containers'] if c['state'] == 'running')} running)")
        print(f"issues now: {list(issues) or 'none'}")
        for m in mails:
            s, b = render(m, snap)
            print(f"\nWOULD SEND to {RECIPIENT}: {s}\n{b}")
        return 0

    for m in mails:
        subject, body = render(m, snap)
        try:
            send_mail(subject, body)
        except Exception as e:  # leave it un-notified so the next run retries
            print(f"mail failed ({m['key']}): {e}", file=sys.stderr)
            continue
        if m["key"] in known:
            known[m["key"]]["notified_at"] = snap["now"]

    save_state({"issues": known, "counters": counters, "boot_time": snap["boot_time"], "last_seen": snap["now"]})
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
