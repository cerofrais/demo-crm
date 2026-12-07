"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Link2, Link2Off, Loader2, Search, X } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { api } from "@/lib/client";
import { stageLabel } from "@/lib/kanban";
import {
  MAX_LINKED_LEADS,
  needsOwnerDecision,
  ownersInSet,
  stagesInSet,
  type LinkableLead,
} from "@/lib/lead-links";

export interface LinkedLead extends LinkableLead {
  guestId: string;
  lastActivityAt: string;
}

/**
 * The linked-leads dialog: who this lead is joined to, and the way to join
 * it to another.
 *
 * Opening a linked lead navigates by `?lead=<id>`, the same deep link the
 * Tasks list uses — so a lead the viewer is not allowed to open fails with
 * the message that already exists rather than a blank drawer.
 */
export function LinkedLeadsDialog({
  enquiryId,
  guestName,
  onClose,
  onChanged,
  onOpenLead,
}: {
  enquiryId: string;
  guestName: string;
  onClose: () => void;
  onChanged: () => void;
  onOpenLead: (id: string) => void;
}) {
  const [linked, setLinked] = useState<LinkedLead[] | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LinkedLead[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The candidate picked but not yet linked — the owner question comes first. */
  const [pending, setPending] = useState<LinkedLead | null>(null);
  const [owner, setOwner] = useState<string | null>(null);

  async function load() {
    try {
      setLinked(await api.get<LinkedLead[]>(`/api/enquiries/${enquiryId}/links`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load linked leads.");
      setLinked([]);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enquiryId]);

  // Debounced so typing a phone number is one search, not ten.
  useEffect(() => {
    if (query.trim().length < 2) {
      setResults(null);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      api
        .get<LinkedLead[]>(
          `/api/enquiries/link-candidates?q=${encodeURIComponent(query)}&exclude=${enquiryId}`,
        )
        .then(setResults)
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [query, enquiryId]);

  const current = linked ?? [];
  // What the set WOULD be, so the owner question is asked about the result
  // rather than about the half of it that already exists.
  const prospective = pending ? [...(current.length ? current : [selfPlaceholder()]), pending] : [];
  const mustChooseOwner = pending ? needsOwnerDecision(prospective) : false;
  const owners = ownersInSet(prospective);

  function selfPlaceholder(): LinkedLead {
    return {
      id: enquiryId,
      guestId: "",
      guestName,
      guestPhone: null,
      stage: "new_lead",
      assignedToSub: null,
      assignedToName: null,
      linkGroupId: null,
      deletedAt: null,
      lastActivityAt: "",
    };
  }

  async function confirmLink() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/enquiries/${enquiryId}/links`, {
        withIds: [pending.id],
        ...(mustChooseOwner || owner ? { assignToSub: owner } : {}),
      });
      setPending(null);
      setOwner(null);
      setQuery("");
      setResults(null);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not link the leads.");
    } finally {
      setBusy(false);
    }
  }

  async function unlink(id: string) {
    if (!window.confirm("Take this lead out of the linked set? The others stay linked.")) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete(`/api/enquiries/${id}/links`);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not unlink the lead.");
    } finally {
      setBusy(false);
    }
  }

  const spread = stagesInSet(current);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal>
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg border border-border bg-background shadow-xl">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <Link2 className="h-5 w-5" /> Linked leads
          </h3>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5 text-muted-foreground" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
          )}

          {linked === null ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : current.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This lead isn&apos;t linked to anything yet. Find the other lead for{" "}
              <span className="font-medium text-foreground">{guestName}</span> below — they keep their own
              numbers and conversations, but move through the pipeline together from now on.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-border rounded-md border border-border">
                {current.map((l) => (
                  <li key={l.id} className="flex items-start gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenLead(l.id)}
                      className="min-w-0 flex-1 text-left"
                      disabled={l.id === enquiryId}
                    >
                      <span className="block truncate text-sm font-medium text-foreground">
                        {l.guestName}
                        {l.id === enquiryId && (
                          <span className="ml-1.5 text-xs font-normal text-muted-foreground">(this one)</span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {l.guestPhone ?? "no number"} · {stageLabel(l.stage)} ·{" "}
                        {l.assignedToName ?? "Unassigned"}
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      onClick={() => unlink(l.id)}
                      title="Unlink this lead"
                    >
                      <Link2Off className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
              {spread.length > 1 && (
                <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
                  {/* Linking deliberately does not drag anyone forward:
                      arriving in a stage is what raises its tasks, and the
                      set should not fire three payment chases because one of
                      them was already paid. */}
                  These are in different stages ({spread.map(stageLabel).join(", ")}). Linking leaves them
                  where they are — the next move takes them all together.
                </p>
              )}
            </>
          )}

          {current.length < MAX_LINKED_LEADS && (
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Link another lead
              </p>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name, phone or email…"
                  className="pl-8"
                />
              </div>

              {searching && (
                <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Searching…
                </p>
              )}
              {!searching && results?.length === 0 && (
                <p className="py-2 text-sm text-muted-foreground">No leads match that.</p>
              )}
              {!searching && results && results.length > 0 && (
                <ul className="divide-y divide-border rounded-md border border-border">
                  {results
                    .filter((r) => !current.some((c) => c.id === r.id))
                    .map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setPending(r);
                            setOwner(null);
                          }}
                          className="block w-full px-3 py-2.5 text-left transition-colors hover:bg-secondary"
                        >
                          <span className="block truncate text-sm font-medium text-foreground">
                            {r.guestName}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {r.guestPhone ?? "no number"} · {stageLabel(r.stage)} ·{" "}
                            {r.assignedToName ?? "Unassigned"}
                            {r.linkGroupId && " · already linked to others"}
                          </span>
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}

          {pending && (
            <div className="space-y-3 rounded-md border border-border bg-secondary/40 p-3">
              <p className="text-sm">
                Link <span className="font-medium">{guestName}</span> with{" "}
                <span className="font-medium">{pending.guestName}</span>
                {pending.linkGroupId && " and everyone already linked to them"}?
              </p>

              {mustChooseOwner ? (
                <div className="space-y-1.5">
                  {/* Asked, never guessed: picking one silently would take a
                      lead off somebody without telling either of them. */}
                  <p className="text-xs text-muted-foreground">
                    These leads belong to different people. Who should own all of them?
                  </p>
                  {owners.map((o) => (
                    <label key={o.sub} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="link-owner"
                        checked={owner === o.sub}
                        onChange={() => setOwner(o.sub)}
                      />
                      {o.name}
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="link-owner"
                      checked={owner === null}
                      onChange={() => setOwner(null)}
                    />
                    Leave unassigned
                  </label>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  They stay with {ownersInSet(prospective)[0]?.name ?? "nobody"} and move through the
                  pipeline together.
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setPending(null)} disabled={busy}>
                  Cancel
                </Button>
                <Button size="sm" onClick={confirmLink} disabled={busy}>
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />} Link them
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
