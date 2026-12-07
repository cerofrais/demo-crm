"use client";

/**
 * The "Clinical forms" section of Health Records: find a guest — any guest, with
 * a pre-arrival record or without — then fill, read and print their in-stay
 * forms.
 */
import type { RecordsSection } from "@/lib/health";
import { useCallback, useEffect, useRef, useState } from "react";
import { BedDouble, ChevronLeft, ClipboardList, Loader2, RefreshCw, Search } from "lucide-react";
import { Avatar, Button, Input } from "@/components/ui";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";
import { istDate } from "@/lib/stay-billing";
import type { ClinicalGuestFormsDTO, ClinicalGuestRowDTO } from "@/lib/clinical-forms/types";
import { FormEditor, type ClinicalPermissions } from "./form-editor";
import { GuestForms } from "./guest-forms";
import { ScanDialog } from "./attachments";
import { useUnsavedGuard } from "./use-unsaved-guard";

export interface FormsLocation {
  guestId: string | null;
  formId: string | null;
}

export function ClinicalFormsWorkspace({
  permissions,
  request,
  onLocationChange,
  onOpenRecords,
}: {
  permissions: ClinicalPermissions;
  /** Somewhere else on the screen asked for a guest (or a link did, on load).
   *  A new object each time, so asking twice works. */
  request: FormsLocation | null;
  onLocationChange: (location: FormsLocation) => void;
  onOpenRecords: (section: RecordsSection, guestId: string) => void;
}) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ClinicalGuestRowDTO[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [location, setLocation] = useState<FormsLocation>({ guestId: null, formId: null });
  const [data, setData] = useState<ClinicalGuestFormsDTO | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { setDirty, leave } = useUnsavedGuard();
  const { guestId, formId } = location;
  const current = useRef(location);
  current.current = location;

  // The newest search wins, whatever order the answers arrive in.
  const searchSeq = useRef(0);
  const search = useCallback(async (term: string) => {
    const seq = ++searchSeq.current;
    setSearching(true);
    try {
      const res = await api.get<{ items: ClinicalGuestRowDTO[] }>(
        `/api/clinical-forms/guests?${new URLSearchParams({ q: term })}`,
      );
      if (seq !== searchSeq.current) return;
      setRows(res.items);
      setSearchError(null);
    } catch (e) {
      if (seq === searchSeq.current) setSearchError(e instanceof Error ? e.message : "Search failed");
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void search(q), q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [q, search]);

  const loadGuest = useCallback(async (id: string) => {
    try {
      const res = await api.get<ClinicalGuestFormsDTO>(`/api/guests/${id}/clinical-forms`);
      // Never show one guest's forms under another: drop a late answer.
      if (current.current.guestId !== id) return;
      setData(res);
      setDataError(null);
    } catch (e) {
      if (current.current.guestId === id) setDataError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    setDataError(null);
    if (guestId) void loadGuest(guestId);
  }, [guestId, loadGuest]);

  const go = useCallback(
    (next: FormsLocation) => {
      current.current = next;
      setNotice(null);
      setScanning(false);
      setLocation(next);
      onLocationChange(next);
    },
    [onLocationChange],
  );

  useEffect(() => {
    if (!request?.guestId) return;
    const here = current.current;
    // Already there: leave an open form (and anything typed in it) alone.
    if (request.guestId === here.guestId && (!request.formId || request.formId === here.formId)) {
      onLocationChange(here);
      return;
    }
    leave(() => go(request));
  }, [request, leave, go, onLocationChange]);

  const refresh = useCallback(() => {
    if (current.current.guestId) void loadGuest(current.current.guestId);
  }, [loadGuest]);

  const shown = data && data.guest.id === guestId ? data : null;

  return (
    <div className="flex h-full">
      {/* Guest search. On a phone it gives way to the guest; on a tablet, to an
          open form, which needs the width. */}
      <div
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-border bg-background md:w-72 xl:w-80",
          guestId && "hidden md:flex",
          formId && "md:hidden lg:flex",
        )}
      >
        <div className="border-b border-border p-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            {searching && (
              <RefreshCw className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
            )}
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, phone or UHID…"
              aria-label="Search guests"
              className="pl-8"
            />
          </div>
          {!q.trim() && (
            <p className="mt-2 text-xs text-muted-foreground">In-house and recently filled. Search to find any guest.</p>
          )}
        </div>
        <div data-scroll-container className="flex-1 overflow-y-auto p-2">
          {searchError && <p className="px-2 py-2 text-sm text-destructive">{searchError}</p>}
          {rows.map((g) => (
            <button
              key={g.id}
              onClick={() => {
                if (g.id !== guestId || formId) leave(() => go({ guestId: g.id, formId: null }));
              }}
              className={cn(
                "mb-1 flex min-h-[48px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                guestId === g.id ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-secondary",
              )}
            >
              <Avatar name={g.fullName} className="h-8 w-8" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-foreground">{g.fullName}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {[g.uhid, g.phone].filter(Boolean).join(" · ")}
                </div>
              </div>
              {g.inRoom && (
                <span className="flex shrink-0 items-center gap-0.5 text-xs text-brand-700" title="Staying now">
                  <BedDouble className="h-3.5 w-3.5" /> {g.inRoom}
                </span>
              )}
              {g.formCount > 0 && (
                <span className="shrink-0 rounded-full bg-secondary px-1.5 text-xs text-secondary-foreground" title="Clinical forms">
                  {g.formCount}
                </span>
              )}
            </button>
          ))}
          {!searching && !searchError && rows.length === 0 && (
            <p className="px-2 py-8 text-center text-sm text-muted-foreground">
              {q.trim() ? "No guests found." : "Search for a guest to start."}
            </p>
          )}
        </div>
      </div>

      <div data-scroll-container className={cn("min-w-0 flex-1 overflow-y-auto", !guestId && "hidden md:block")}>
        {!guestId ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center text-muted-foreground">
            <ClipboardList className="mb-3 h-8 w-8" />
            <p className="text-sm">Select a guest to see and fill their clinical forms.</p>
          </div>
        ) : (
          <>
            {!formId && (
              <button
                onClick={() => go({ guestId: null, formId: null })}
                className="flex min-h-[44px] w-full items-center gap-1 border-b border-border bg-background px-4 text-sm text-muted-foreground md:hidden"
              >
                <ChevronLeft className="h-4 w-4" /> Back to guests
              </button>
            )}
            {/* Only while there is nothing to show: a refresh that fails must
                not take an open form, and what was typed in it, off screen. */}
            {!shown && dataError ? (
              <div className="space-y-3 p-4 md:p-6">
                <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {dataError}
                </div>
                <Button variant="outline" onClick={refresh}>
                  Try again
                </Button>
              </div>
            ) : !shown ? (
              <div className="flex h-full items-center justify-center p-10 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : formId ? (
              <FormEditor
                key={formId}
                formId={formId}
                guest={shown.guest}
                permissions={permissions}
                initialNotice={notice}
                onDirtyChange={setDirty}
                onBack={() => leave(() => go({ guestId, formId: null }))}
                onChanged={refresh}
                onDeleted={() => {
                  go({ guestId, formId: null });
                  refresh();
                  void search(q);
                }}
              />
            ) : (
              <GuestForms
                key={shown.guest.id}
                data={shown}
                permissions={permissions}
                onOpen={(id) => go({ guestId, formId: id })}
                onCreated={(id) => {
                  refresh();
                  void search(q);
                  // Ignore a form created for a guest since navigated away from.
                  if (current.current.guestId === shown.guest.id) go({ guestId: shown.guest.id, formId: id });
                }}
                onAttachScan={() => setScanning(true)}
                onOpenRecords={(section) => onOpenRecords(section, shown.guest.id)}
                onUhidIssued={() => {
                  refresh();
                  void search(q);
                }}
              />
            )}
          </>
        )}
      </div>

      {scanning && shown && (
        <ScanDialog
          guest={shown.guest}
          today={istDate(new Date())}
          onClose={() => {
            setScanning(false);
            refresh();
          }}
          onDone={(id, problem) => {
            go({ guestId: shown.guest.id, formId: id });
            setNotice(problem);
            refresh();
            void search(q);
          }}
        />
      )}
    </div>
  );
}
