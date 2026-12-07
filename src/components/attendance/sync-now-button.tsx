"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui";
import { api } from "@/lib/client";

interface SyncResponse {
  ok: boolean;
  error: string | null;
  daysUpserted: number;
  connection: { ok: boolean; detail: string } | null;
}

/** Runs a TeamOffice sync now and refreshes the page. Admin/Manager only —
 *  the page decides whether to render it, and the API enforces it again. */
export function SyncNowButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post<SyncResponse>("/api/attendance/sync", {});
      setMessage(
        res.ok
          ? { ok: true, text: `Synced — ${res.daysUpserted} records updated.` }
          : { ok: false, text: res.error ?? res.connection?.detail ?? "Sync failed." },
      );
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Sync failed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" onClick={run} disabled={busy}>
        <RefreshCw className={busy ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
        {busy ? "Syncing…" : "Sync now"}
      </Button>
      {message && (
        <span className={message.ok ? "text-xs text-emerald-700" : "max-w-xs text-right text-xs text-rose-700"}>
          {message.text}
        </span>
      )}
    </div>
  );
}
