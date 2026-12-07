"""Run: python3 -m unittest infra/monitor/test_zotac_monitor.py  (from the repo root)"""
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import zotac_monitor as z


def snap(**over):
    base = {
        "now": 100000.0, "boot_time": 50000.0, "uptime_s": 50000.0, "cores": 12,
        "load1": 1.0, "load5": 1.0, "load15": 1.0,
        "gpu": {"ok": True, "fell_off_bus": False, "temp_c": 40.0, "util": 0.0, "error": ""},
        "containers": [], "crm_status": 200, "top": ["5.0 node"], "ollama": {},
        "cpu_temp_c": 50.0, "disk_pct": 24.0, "mem_available_mb": 19000,
    }
    base.update(over)
    return base


class Evaluate(unittest.TestCase):
    def setUp(self):
        # The thresholds are derived from the timer interval; pin the 2-minute
        # shape for the multi-check tests and test the hourly shape explicitly.
        self._saved = (z.INTERVAL_MIN, z.LOAD_RUNS, z.CRM_RUNS)
        z.INTERVAL_MIN, z.LOAD_RUNS, z.CRM_RUNS = 2, 4, 2

    def tearDown(self):
        z.INTERVAL_MIN, z.LOAD_RUNS, z.CRM_RUNS = self._saved

    def test_healthy_box_has_no_issues(self):
        issues, _ = z.evaluate(snap(), {})
        self.assertEqual(issues, {})

    def test_gpu_missing(self):
        s = snap(gpu={"ok": False, "fell_off_bus": False, "error": "No devices were found"}, ollama={"gemma4:latest": {"vram": 0, "size": 1}})
        issues, _ = z.evaluate(s, {})
        self.assertIn("gpu", issues)
        self.assertIn("gemma4:latest", issues["gpu"]["detail"])

    def test_gpu_fell_off_bus_even_if_smi_answers(self):
        issues, _ = z.evaluate(snap(gpu={"ok": True, "fell_off_bus": True, "temp_c": 40.0, "util": 0.0, "error": ""}), {})
        self.assertIn("gpu", issues)

    def test_load_needs_to_be_sustained(self):
        s, c = snap(load5=11.0), {}
        for i in range(z.LOAD_RUNS - 1):
            issues, c = z.evaluate(s, c)
            self.assertNotIn("load", issues)
        issues, c = z.evaluate(s, c)
        self.assertIn("load", issues)
        issues, c = z.evaluate(snap(load5=1.0), c)  # recovers, counter resets
        self.assertNotIn("load", issues)
        self.assertEqual(c["load"], 0)

    def test_stopped_container_with_restart_policy(self):
        cs = [{"name": "tre-nextjs", "state": "exited", "policy": "unless-stopped", "health": ""},
              {"name": "tre-minio-init", "state": "exited", "policy": "no", "health": ""}]
        issues, _ = z.evaluate(snap(containers=cs), {})
        self.assertIn("container:tre-nextjs", issues)
        self.assertNotIn("container:tre-minio-init", issues)

    def test_unhealthy_container(self):
        cs = [{"name": "tre-postgres", "state": "running", "policy": "unless-stopped", "health": "unhealthy"}]
        issues, _ = z.evaluate(snap(containers=cs), {})
        self.assertIn("container:tre-postgres", issues)

    def test_no_container_or_crm_alerts_right_after_boot(self):
        cs = [{"name": "tre-nextjs", "state": "created", "policy": "unless-stopped", "health": ""}]
        issues, c = z.evaluate(snap(uptime_s=60.0, containers=cs, crm_status=0), {"crm": 5})
        self.assertEqual(issues, {})
        self.assertEqual(c["crm"], 0)

    def test_crm_needs_two_failures(self):
        s = snap(crm_status=503)
        issues, c = z.evaluate(s, {})
        self.assertNotIn("crm", issues)
        issues, c = z.evaluate(s, c)
        self.assertIn("crm", issues)

    def test_disk_memory_temperature(self):
        issues, _ = z.evaluate(snap(disk_pct=91.0, mem_available_mb=500, cpu_temp_c=95.0), {})
        self.assertTrue({"disk", "memory", "cpu-hot"} <= set(issues))


class Hourly(unittest.TestCase):
    def test_runs_are_scaled_to_the_interval(self):
        self.assertEqual(z.INTERVAL_MIN, 60)
        self.assertEqual((z.LOAD_RUNS, z.CRM_RUNS), (1, 1))

    def test_one_hourly_check_is_enough_when_both_averages_agree(self):
        issues, _ = z.evaluate(snap(load5=11.0, load15=10.5), {})
        self.assertIn("load", issues)

    def test_a_passing_spike_does_not_trip_it(self):
        issues, _ = z.evaluate(snap(load5=11.0, load15=1.0), {})
        self.assertNotIn("load", issues)

    def test_crm_failure_alerts_on_the_single_check(self):
        issues, _ = z.evaluate(snap(crm_status=503), {})
        self.assertIn("crm", issues)


class PlanMail(unittest.TestCase):
    ISS = {"gpu": {"title": "GPU not available", "detail": "x"}}

    def test_new_problem_mails_once_then_stays_quiet(self):
        mails, known = z.plan_mail(self.ISS, {}, 1000.0, snap())
        self.assertEqual([m["kind"] for m in mails], ["problem"])
        known["gpu"]["notified_at"] = 1000.0
        mails, _ = z.plan_mail(self.ISS, {"issues": known}, 1120.0, snap())
        self.assertEqual(mails, [])

    def test_reminder_after_six_hours(self):
        known = {"gpu": {"first_seen": 0, "notified_at": 0, **self.ISS["gpu"]}}
        mails, _ = z.plan_mail(self.ISS, {"issues": known}, z.REMIND_EVERY_S + 1, snap())
        self.assertEqual([m["kind"] for m in mails], ["reminder"])

    def test_failed_send_is_retried(self):
        known = {"gpu": {"first_seen": 0, "notified_at": None, **self.ISS["gpu"]}}
        mails, _ = z.plan_mail(self.ISS, {"issues": known}, 120.0, snap())
        self.assertEqual([m["kind"] for m in mails], ["problem"])

    def test_resolved_mail_only_if_it_was_announced(self):
        announced = {"gpu": {"first_seen": 0, "notified_at": 10, **self.ISS["gpu"]}}
        mails, known = z.plan_mail({}, {"issues": announced}, 600.0, snap())
        self.assertEqual([m["kind"] for m in mails], ["resolved"])
        self.assertEqual(known, {})
        silent = {"gpu": {"first_seen": 0, "notified_at": None, **self.ISS["gpu"]}}
        mails, _ = z.plan_mail({}, {"issues": silent}, 600.0, snap())
        self.assertEqual(mails, [])

    def test_restart_mail_when_boot_time_moves(self):
        state = {"boot_time": 1000.0, "last_seen": 5000.0, "issues": {}}
        mails, _ = z.plan_mail({}, state, 20000.0, snap(boot_time=19000.0, now=20000.0))
        self.assertEqual([m["kind"] for m in mails], ["restart"])
        subject, body = z.render(mails[0], snap())
        self.assertIn("offline about", subject)

    def test_no_restart_mail_on_first_run_or_same_boot(self):
        self.assertEqual(z.plan_mail({}, {}, 1.0, snap())[0], [])
        state = {"boot_time": 50000.4, "last_seen": 99880.0, "issues": {}}
        self.assertEqual(z.plan_mail({}, state, 100000.0, snap(boot_time=50000.0))[0], [])


# The 12 Nov incident, as the kernel logged it (journalctl -k -o short-iso).
HUNG_LOG = """2026-11-12T14:19:38+0530 zotac-53060 kernel: NVRM: Xid (PCI:0000:01:00): 32, pid=209, name=(udev-worker), channel 0x00000003 intr 00008000
2026-11-12T14:19:38+0530 zotac-53060 kernel: NVRM: GPU0 krcCheckBusError_KERNEL: PCI-E corelogic: FATAL_ERROR_DETECTED
2026-11-12T14:19:46+0530 zotac-53060 kernel: NVRM: krcWatchdog_IMPL: RC watchdog: GPU is probably locked!  Notify Timeout Seconds: 7
2026-11-13T09:16:00+0530 zotac-53060 kernel: NVRM: Xid (PCI:0000:01:00): 8, pid=1770858, name=llama-server, channel 0x0000000a
2026-11-13T09:16:08+0530 zotac-53060 kernel: NVRM: Xid (PCI:0000:01:00): 8, pid=1771006, name=llama-server, channel 0x0000000a
"""


def gpu_with(klog):
    return {"ok": True, "fell_off_bus": False, "temp_c": 40.0, "util": 0.0, "error": "", "faults": z.parse_gpu_faults(klog)}


class GpuFaults(unittest.TestCase):
    def test_parses_codes_counts_and_the_window(self):
        f = z.parse_gpu_faults(HUNG_LOG)
        self.assertEqual(f["codes"], {32: 1, 8: 2})
        self.assertEqual(f["first"], "2026-11-12T14:19:38+0530")
        self.assertEqual(f["last"], "2026-11-13T09:16:08+0530")
        self.assertTrue(f["locked"])
        self.assertTrue(f["pcie_fatal"])
        self.assertFalse(f["fell_off"])

    def test_empty_journal_is_clean(self):
        for text in ("", "-- No entries --"):
            f = z.parse_gpu_faults(text)
            self.assertEqual(f["codes"], {})
            self.assertFalse(f["locked"] or f["pcie_fatal"] or f["fell_off"])

    def test_a_hung_gpu_alerts_even_though_nvidia_smi_answers(self):
        issues, _ = z.evaluate(snap(gpu=gpu_with(HUNG_LOG)), {})
        self.assertIn("gpu", issues)
        self.assertEqual(issues["gpu"]["title"], "GPU hung or faulting")
        self.assertIn("Xid 8 x2", issues["gpu"]["detail"])
        self.assertIn("Xid 32", issues["gpu"]["detail"])
        self.assertIn("probably locked", issues["gpu"]["detail"])
        self.assertIn("2026-11-12T14:19:38", issues["gpu"]["detail"])
        self.assertIn("AI_PIPELINE_ENABLED", issues["gpu"]["detail"])

    def test_the_watchdog_alone_is_enough(self):
        log = "2026-11-13T09:16:08+0530 h kernel: NVRM: krcWatchdog_IMPL: RC watchdog: GPU is probably locked!  Notify Timeout Seconds: 7\n"
        issues, _ = z.evaluate(snap(gpu=gpu_with(log)), {})
        self.assertIn("gpu", issues)

    def test_errors_an_application_can_cause_on_its_own_are_not_the_card_failing(self):
        log = ("2026-11-13T09:00:00+0530 h kernel: NVRM: Xid (PCI:0000:01:00): 13, pid=1, Graphics Exception\n"
               "2026-11-13T09:00:01+0530 h kernel: NVRM: Xid (PCI:0000:01:00): 31, pid=1, MMU Fault\n"
               "2026-11-13T09:00:02+0530 h kernel: NVRM: Xid (PCI:0000:01:00): 43, pid=1, Reset Channel Verif Error\n")
        issues, _ = z.evaluate(snap(gpu=gpu_with(log)), {})
        self.assertNotIn("gpu", issues)

    def test_fallen_off_the_bus_keeps_its_own_title_and_the_power_cycle_advice(self):
        log = "2026-11-10T11:14:25+0530 h kernel: NVRM: Xid (PCI:0000:01:00): 79, GPU has fallen off the bus.\n"
        g = gpu_with(log)
        g["fell_off_bus"] = g["faults"]["fell_off"] or 79 in g["faults"]["codes"]
        issues, _ = z.evaluate(snap(gpu=g), {})
        self.assertEqual(issues["gpu"]["title"], "GPU not available")
        self.assertIn("power cycle", issues["gpu"]["detail"])

    def test_the_alert_lasts_until_the_next_boot_then_clears(self):
        # The journal is read per boot, so a power cycle empties it and the
        # problem resolves on the next check.
        issues, _ = z.evaluate(snap(gpu=gpu_with(HUNG_LOG)), {})
        state = {"issues": {k: {**v, "first_seen": 0.0, "notified_at": 1.0} for k, v in issues.items()}}
        issues2, _ = z.evaluate(snap(gpu=gpu_with("")), {})
        mails, _ = z.plan_mail(issues2, state, 4000.0, snap())
        self.assertEqual([m["kind"] for m in mails], ["resolved"])

    def test_snapshot_label(self):
        self.assertEqual(z.gpu_label(gpu_with("")), "ok")
        self.assertEqual(z.gpu_label(gpu_with(HUNG_LOG)), "FAULTING")
        self.assertEqual(z.gpu_label({"ok": False}), "MISSING")


if __name__ == "__main__":
    unittest.main()
