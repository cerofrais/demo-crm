"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Search,
  RefreshCw,
  HeartPulse,
  Lock,
  Loader2,
  Save,
  ShieldCheck,
  Mail,
  FileText,
  ChevronLeft,
  Printer,
  Trash2,
  ClipboardList,
  Stethoscope,
} from "lucide-react";
import { Input, Card, Badge, Button, Select, Textarea, Avatar, Dialog } from "@/components/ui";
import { ConversationPanel } from "@/components/conversation/conversation-panel";
import {
  ClinicalFormsWorkspace,
  type FormsLocation,
} from "@/components/clinical-forms/clinical-forms-workspace";
import type { ClinicalPermissions } from "@/components/clinical-forms/form-editor";
import { api } from "@/lib/client";
import { cn, formatIST } from "@/lib/utils";
import {
  HEALTH_SECTIONS,
  emptyHealthRecord,
  type HealthRecord,
  type RecordsSection,
  type FormEmail,
  type FieldDef,
  type YesNoDetail,
} from "@/lib/health";
import { formatFormDate } from "@/lib/clinical-forms/editor";

interface GuestRow {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  ageGroup: string | null;
  hasHealthProfile: boolean;
}
/** One row per RECORD. Several rows can share a phone — a family submits one
 *  screening form each and they all resolve to the same guest. */
interface RecordRow {
  recordId: string;
  guestId: string;
  name: string;
  phone: string;
  guestName: string;
  hasDuplicate: boolean;
  updatedAt: string;
}
/** One screening-form submission. A guest can have several — a family shares
 *  a phone number, and Guest.phone is unique. */
interface HealthRecordRow {
  id: string;
  subjectName: string | null;
  hasDuplicate: boolean;
  complimentary: boolean;
  /** Received by email: only the care plan can be changed. */
  frozen: boolean;
  formEmail: FormEmail | null;
  updatedAt: string;
  record: HealthRecord;
  schemaMismatch: boolean;
}
interface GuestDetail {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  city: string | null;
  gender: string | null;
  age: number | null;
  isReturning: boolean;
}

export type HealthSection = RecordsSection | "forms";

const SECTIONS: { key: HealthSection; label: string; icon: typeof HeartPulse }[] = [
  { key: "pre-arrival", label: "Pre-arrival records", icon: HeartPulse },
  { key: "complimentary", label: "Complimentary records", icon: Stethoscope },
  { key: "forms", label: "Clinical forms", icon: ClipboardList },
];

const RECORD_SECTIONS: RecordsSection[] = ["pre-arrival", "complimentary"];

/** How each list of records names what it holds. */
const WORDING: Record<RecordsSection, { one: string; many: string; form: string }> = {
  "pre-arrival": { one: "pre-arrival record", many: "pre-arrival records", form: "screening form" },
  complimentary: { one: "complimentary record", many: "complimentary records", form: "consultation form" },
};

/**
 * Health Records: the screening forms guests send before they arrive, the
 * complimentary doctor consultation requests, and the clinical forms filled
 * from arrival onwards.
 *
 * Every section stays mounted once seen, so flipping between them never throws
 * away what is half typed in another.
 */
export function HealthWorkspace({
  sections,
  canEditPreArrival,
  formPermissions,
  initialSection,
  initialForms,
}: {
  /** The sections this person may open — each has its own view permission. */
  sections: HealthSection[];
  canEditPreArrival: boolean;
  formPermissions: ClinicalPermissions;
  initialSection: HealthSection;
  /** From the address bar, so a reload or a shared link lands on the same form. */
  initialForms: FormsLocation | null;
}) {
  const [section, setSection] = useState<HealthSection>(initialSection);
  const [seen, setSeen] = useState<Record<HealthSection, boolean>>({
    "pre-arrival": initialSection === "pre-arrival",
    complimentary: initialSection === "complimentary",
    forms: initialSection === "forms",
  });
  const [formsRequest, setFormsRequest] = useState<FormsLocation | null>(
    initialSection === "forms" ? initialForms : null,
  );
  // A link to a guest's record opens straight onto it.
  const [recordRequests, setRecordRequests] = useState<Partial<Record<RecordsSection, { guestId: string }>>>(
    initialSection !== "forms" && initialForms?.guestId ? { [initialSection]: { guestId: initialForms.guestId } } : {},
  );
  const formsLocation = useRef<FormsLocation>(
    (initialSection === "forms" ? initialForms : null) ?? { guestId: null, formId: null },
  );

  /** Ids only — nothing about a person belongs in a URL. */
  const writeUrl = useCallback((next: HealthSection) => {
    const params = new URLSearchParams();
    if (next === "forms") {
      params.set("section", "forms");
      const { guestId, formId } = formsLocation.current;
      if (guestId) params.set("guest", guestId);
      if (guestId && formId) params.set("form", formId);
    } else if (next === "complimentary") {
      params.set("section", "complimentary");
    }
    const query = params.toString();
    window.history.replaceState(null, "", query ? `/health?${query}` : "/health");
  }, []);

  function show(next: HealthSection) {
    if (!sections.includes(next)) return;
    setSection(next);
    setSeen((s) => ({ ...s, [next]: true }));
    writeUrl(next);
  }

  function openRecords(next: RecordsSection, guestId: string) {
    setRecordRequests((r) => ({ ...r, [next]: { guestId } }));
    show(next);
  }

  const sectionRef = useRef(section);
  sectionRef.current = section;
  const onFormsLocation = useCallback(
    (location: FormsLocation) => {
      formsLocation.current = location;
      if (sectionRef.current === "forms") writeUrl("forms");
    },
    [writeUrl],
  );

  return (
    <div className="flex h-full flex-col print:block print:h-auto">
      <div role="tablist" aria-label="Health records" className="no-print flex shrink-0 gap-1 border-b border-border bg-background px-3">
        {SECTIONS.filter((s) => sections.includes(s.key)).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            onClick={() => show(key)}
            className={cn(
              "-mb-px flex min-h-[44px] items-center gap-1.5 border-b-2 px-3 text-sm font-medium",
              section === key
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 print:block">
        {RECORD_SECTIONS.filter((key) => seen[key]).map((key) => (
          <div key={key} className={cn("h-full print:h-auto", section !== key && "hidden")}>
            <RecordsWorkspace
              kind={key}
              canEdit={canEditPreArrival}
              canOpenClinicalForms={sections.includes("forms")}
              request={recordRequests[key] ?? null}
              onOpenOtherRecords={(guestId) =>
                openRecords(key === "pre-arrival" ? "complimentary" : "pre-arrival", guestId)
              }
              onOpenClinicalForms={(guestId) => {
                // The forms section reports where it ends up: it may keep an
                // unsaved form on screen instead.
                setFormsRequest({ guestId, formId: null });
                show("forms");
              }}
            />
          </div>
        ))}
        {seen.forms && (
          <div className={cn("h-full", section !== "forms" && "hidden")}>
            <ClinicalFormsWorkspace
              permissions={formPermissions}
              request={formsRequest}
              onLocationChange={onFormsLocation}
              onOpenRecords={openRecords}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function RecordsWorkspace({
  kind,
  canEdit,
  canOpenClinicalForms,
  request,
  onOpenClinicalForms,
  onOpenOtherRecords,
}: {
  kind: RecordsSection;
  canEdit: boolean;
  canOpenClinicalForms: boolean;
  /** Another section asking for this guest's record. */
  request: { guestId: string } | null;
  onOpenClinicalForms: (guestId: string) => void;
  onOpenOtherRecords: (guestId: string) => void;
}) {
  const words = WORDING[kind];
  const [q, setQ] = useState("");
  // Default ON: this screen exists to work on health records, and listing
  // every guest in the CRM buried the few hundred that actually have one.
  // Complimentary records only come from the form, so that list has no other
  // mode.
  const [onlyWithRecords, setOnlyWithRecords] = useState(true);
  const [rows, setRows] = useState<GuestRow[]>([]);
  const [recordRows, setRecordRows] = useState<RecordRow[]>([]);
  // Real counts from the server: the list is capped, so its length is not the number of records.
  const [counts, setCounts] = useState<{ matching: number; all: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Which record the detail pane opens on. Set when a record row is clicked;
  // null means "the guest's first", which is what picking a guest gives you.
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout>>();

  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const unsaved = useRef(false);
  useEffect(() => {
    // Already open: leave it, and anything unsaved on it, as it is.
    if (!request || request.guestId === selectedRef.current) return;
    // The other record may hold edits made before going to the forms section.
    if (unsaved.current && !window.confirm(`The open ${words.one} has unsaved changes. Discard them?`)) return;
    unsaved.current = false;
    setSelectedId(request.guestId);
    setSelectedRecordId(null);
  }, [request, words]);

  const search = useCallback(async (term: string, onlyWithRecordsNow: boolean) => {
    setSearching(true);
    try {
      const params = new URLSearchParams({ q: term });
      if (onlyWithRecordsNow) {
        // Records, one row each. Listing guests here showed a family of three
        // as a single line and buried two of their records inside it.
        params.set("kind", kind);
        const data = await api.get<{ items: RecordRow[]; total: number; all: number }>(`/api/health/records?${params}`);
        setRecordRows(data.items);
        setCounts({ matching: data.total, all: data.all });
        setRows([]);
      } else {
        // Guests, including those with no record — the only way to start one
        // for somebody who has never submitted a form.
        const data = await api.get<{ items: GuestRow[]; total: number }>(`/api/guests?${params}`);
        setRows(data.items);
        setRecordRows([]);
        setCounts(null);
      }
    } finally {
      setSearching(false);
    }
  }, [kind]);

  useEffect(() => {
    clearTimeout(debounce.current);
    // The checkbox settles immediately; only typing is debounced.
    debounce.current = setTimeout(() => search(q, onlyWithRecords), q ? 250 : 0);
    return () => clearTimeout(debounce.current);
  }, [q, onlyWithRecords, search]);

  return (
    <div className="flex h-full">
      {/* Left: guest search — full width on phone, hidden once a guest is picked */}
      <div
        className={cn(
          "no-print flex w-full shrink-0 flex-col border-r border-border bg-background md:w-80",
          selectedId && "hidden md:flex",
        )}
      >
        <div className="border-b border-border p-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            {searching && (
              <RefreshCw className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
            )}
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search guest by name / phone…"
              className="pl-8"
            />
          </div>
          {kind === "pre-arrival" && (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={onlyWithRecords}
                onChange={(e) => setOnlyWithRecords(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-brand-600"
              />
              Only people with a pre-arrival record
            </label>
          )}
        </div>
        {/* How many health records there are — and, while searching, how many match. */}
        {onlyWithRecords && counts && (
          <div className="border-b border-border bg-secondary/40 px-3 py-1.5 text-xs text-muted-foreground" role="status">
            <span className="font-semibold text-foreground">{counts.all.toLocaleString("en-IN")}</span> {words.many}
            {q.trim() && (
              <>
                {" · "}
                <span className="font-semibold text-foreground">{counts.matching.toLocaleString("en-IN")}</span> match
              </>
            )}
            {counts.matching > recordRows.length && ` · showing the first ${recordRows.length.toLocaleString("en-IN")}, search to narrow`}
          </div>
        )}
        {/* data-scroll-container: real scroller on this screen (<main> doesn't
            scroll here) so overlays can lock it — see ui/sheet.tsx. */}
        <div data-scroll-container className="flex-1 overflow-y-auto p-2">
          {/* Record rows: one per health record, so each family member is
              their own line. Two rows sharing a phone is normal here. */}
          {recordRows.map((r) => (
            <button
              key={r.recordId}
              onClick={() => {
                setSelectedId(r.guestId);
                setSelectedRecordId(r.recordId);
              }}
              className={cn(
                "mb-1 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                selectedRecordId === r.recordId
                  ? "bg-brand-50 ring-1 ring-brand-200"
                  : "hover:bg-secondary",
              )}
            >
              <Avatar name={r.name} className="h-8 w-8" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
                  {r.hasDuplicate && (
                    <Badge className="shrink-0 bg-amber-100 text-amber-900">Duplicate</Badge>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {r.phone}
                  {/* Only when the record is about somebody other than the
                      guest whose number it arrived on — otherwise it would
                      just repeat the line above. */}
                  {r.name.trim().toLowerCase() !== r.guestName.trim().toLowerCase() &&
                    ` · via ${r.guestName}`}
                </div>
              </div>
              <HeartPulse className="h-4 w-4 shrink-0 text-brand-600" />
            </button>
          ))}
          {rows.map((g) => (
            <button
              key={g.id}
              onClick={() => {
                setSelectedId(g.id);
                setSelectedRecordId(null);
              }}
              className={cn(
                "mb-1 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                selectedId === g.id ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-secondary",
              )}
            >
              <Avatar name={g.fullName} className="h-8 w-8" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-foreground">
                  {g.fullName}
                </div>
                <div className="truncate text-xs text-muted-foreground">{g.phone}</div>
              </div>
              {g.hasHealthProfile && (
                <HeartPulse className="h-4 w-4 shrink-0 text-brand-600" />
              )}
            </button>
          ))}
          {!searching && rows.length === 0 && recordRows.length === 0 && (
            <p className="px-2 py-8 text-center text-sm text-muted-foreground">
              {onlyWithRecords ? `No ${words.many} found.` : "No guests found."}
            </p>
          )}
        </div>
      </div>

      {/* Right: pre-arrival record — hidden on phone until a guest is picked */}
      <div
        data-scroll-container
        className={cn(
          "min-w-0 flex-1 overflow-y-auto",
          !selectedId && "hidden md:block",
        )}
      >
        {selectedId ? (
          <>
            <button
              onClick={() => setSelectedId(null)}
              className="no-print flex min-h-[44px] w-full items-center gap-1 border-b border-border bg-background px-4 text-sm text-muted-foreground md:hidden"
            >
              <ChevronLeft className="h-4 w-4" /> Back to guests
            </button>
            <HealthDetail
              key={`${selectedId}:${selectedRecordId ?? "first"}`}
              kind={kind}
              onOpenOtherRecords={() => onOpenOtherRecords(selectedId)}
              guestId={selectedId}
              initialRecordId={selectedRecordId}
              onRecordChange={setSelectedRecordId}
              canEdit={canEdit}
              onOpenClinicalForms={() => onOpenClinicalForms(selectedId)}
              onUnsavedChange={(value) => {
                unsaved.current = value;
              }}
              // Re-run under the CURRENT filter: saving a record for a guest
              // who had none is exactly what makes them match it.
              onSaved={() => search(q, onlyWithRecords)}
            />
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center text-center text-muted-foreground">
            <Lock className="mb-3 h-8 w-8" />
            <p className="text-sm">Select a guest to view their encrypted {words.one}.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function HealthDetail({
  kind,
  onOpenOtherRecords,
  guestId,
  initialRecordId,
  onRecordChange,
  canEdit,
  onSaved,
  onOpenClinicalForms,
  onUnsavedChange,
}: {
  kind: RecordsSection;
  /** Show this guest's records of the other kind. */
  onOpenOtherRecords: () => void;
  guestId: string;
  /** Open on this record. Null = the guest's first, which is what clicking a
   *  guest (rather than a record) means. */
  initialRecordId: string | null;
  /** Reports the record now open, so the list highlight follows the tabs. */
  onRecordChange: (id: string | null) => void;
  canEdit: boolean;
  onSaved: () => void;
  onOpenClinicalForms: () => void;
  onUnsavedChange: (unsaved: boolean) => void;
}) {
  const [guest, setGuest] = useState<GuestDetail | null>(null);
  const [view, setView] = useState<"record" | "conversation">("record");
  const [record, setRecord] = useState<HealthRecord>(emptyHealthRecord());
  const [records, setRecords] = useState<HealthRecordRow[]>([]);
  // How many the guest has on the other list.
  const [otherCount, setOtherCount] = useState(0);
  const words = WORDING[kind];
  const otherWords = WORDING[kind === "pre-arrival" ? "complimentary" : "pre-arrival"];
  // Which record is open. Null means the guest has none and Save creates one.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // A legacy record whose shape no longer matches the schema is returned as an
  // EMPTY editable form; saving over it would destroy the original (no versioning),
  // so we surface it and require an explicit acknowledgement before writing.
  const [schemaMismatch, setSchemaMismatch] = useState(false);
  const [ackMismatch, setAckMismatch] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(null);
    setAckMismatch(false);
    Promise.all([
      api.get<GuestDetail>(`/api/guests/${guestId}`),
      api.get<{ records: HealthRecordRow[] }>(`/api/guests/${guestId}/health`),
    ])
      .then(([g, h]) => {
        const all = h.records ?? [];
        const rows = all.filter((r) => r.complimentary === (kind === "complimentary"));
        setOtherCount(all.length - rows.length);
        setGuest(g);
        setRecords(rows);
        // Honour the record the list row asked for; fall back to the first if
        // it has since been deleted.
        const open = rows.find((r) => r.id === initialRecordId) ?? rows[0] ?? null;
        setActiveId(open?.id ?? null);
        setRecord(open?.record ?? emptyHealthRecord());
        setExists(rows.length > 0);
        setUpdatedAt(open?.updatedAt ?? null);
        setSchemaMismatch(Boolean(open?.schemaMismatch));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, [guestId, initialRecordId, kind]);

  /** Open a different record for the same guest. Deliberately drops any
   *  unsaved edit rather than carrying it across — copying one family
   *  member's answers onto another's record is the exact harm this screen
   *  now exists to prevent. */
  const activeRecord = records.find((r) => r.id === activeId) ?? null;
  const frozen = activeRecord?.frozen ?? false;
  const edited =
    !loading && JSON.stringify(record) !== JSON.stringify(activeRecord?.record ?? emptyHealthRecord());
  useEffect(() => {
    onUnsavedChange(edited);
  });

  function openRecord(row: HealthRecordRow) {
    setActiveId(row.id);
    onRecordChange(row.id);
    setRecord(row.record);
    setUpdatedAt(row.updatedAt);
    setSchemaMismatch(row.schemaMismatch);
    setAckMismatch(false);
    setSavedAt(null);
    setError(null);
  }

  function set<K extends keyof HealthRecord>(k: K, v: HealthRecord[K]) {
    setRecord((r) => ({ ...r, [k]: v }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // Only send the acknowledgement when the record was flagged as an outdated
      // shape and the doctor has explicitly confirmed the overwrite.
      // recordId is what stops a save landing on a sibling's record when the
      // guest has more than one; the API refuses an ambiguous write anyway.
      const params = new URLSearchParams();
      if (activeId) params.set("recordId", activeId);
      if (schemaMismatch && ackMismatch) params.set("acknowledgeSchemaMismatch", "true");
      const qs = params.toString();
      const url = `/api/guests/${guestId}/health${qs ? `?${qs}` : ""}`;
      const res = await api.put<{ saved: boolean; recordId: string; updatedAt: string }>(url, record);
      setExists(true);
      setActiveId(res.recordId);
      setRecords((rs) =>
        rs.some((r) => r.id === res.recordId)
          ? rs.map((r) => (r.id === res.recordId ? { ...r, record, updatedAt: res.updatedAt, schemaMismatch: false } : r))
          : [...rs, { id: res.recordId, subjectName: null, hasDuplicate: false, complimentary: false, frozen: false, formEmail: null, updatedAt: res.updatedAt, record, schemaMismatch: false }],
      );
      setUpdatedAt(res.updatedAt);
      setSavedAt(formatIST(new Date(), { timeStyle: "medium" }));
      setSchemaMismatch(false);
      setAckMismatch(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function deleteRecord() {
    setDeleting(true);
    setError(null);
    try {
      await api.delete(
        `/api/guests/${guestId}/health${activeId ? `?recordId=${encodeURIComponent(activeId)}` : ""}`,
      );
      // Fall back to whatever record is left rather than blanking the screen:
      // deleting one of a family's records must not look like the guest lost
      // all of them.
      const remaining = records.filter((r) => r.id !== activeId);
      setRecords(remaining);
      const next = remaining[0] ?? null;
      setActiveId(next?.id ?? null);
      setRecord(next?.record ?? emptyHealthRecord());
      setExists(remaining.length > 0);
      setUpdatedAt(next?.updatedAt ?? null);
      setSavedAt(null);
      setConfirmingDelete(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div>
      {/* Header */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-brand-700 px-6 py-4 text-white">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-sm font-semibold">
            {guest?.fullName.split(/\s+/).slice(0, 2).map((p) => p[0]).join("")}
          </div>
          <div>
            <div className="flex items-center gap-2 text-lg font-semibold">
              {guest?.fullName}
              {guest?.isReturning && (
                <Badge className="bg-white/20 text-white">Returning</Badge>
              )}
            </div>
            <div className="text-sm text-white/80">
              {guest?.phone}
              {guest?.age != null && ` · ${guest.age} yrs`}
              {guest?.gender && ` · ${guest.gender}`}
              {guest?.city && ` · ${guest.city}`}
            </div>
          </div>
        </div>
        <div className="no-print flex flex-wrap items-center gap-3">
          {/* One click from a guest's pre-arrival record to their in-stay forms. */}
          <Button
            variant="secondary"
            onClick={onOpenClinicalForms}
            className="bg-white text-brand-700 hover:bg-white/90"
          >
            <ClipboardList className="h-4 w-4" />
            Clinical forms
          </Button>
          {/* Record ↔ Conversation toggle */}
          <div className="flex rounded-lg bg-white/15 p-0.5 text-sm">
            <button
              onClick={() => setView("record")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1",
                view === "record" ? "bg-white text-brand-700" : "text-white/85",
              )}
            >
              <FileText className="h-3.5 w-3.5" /> Record
            </button>
            <button
              onClick={() => setView("conversation")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1",
                view === "conversation" ? "bg-white text-brand-700" : "text-white/85",
              )}
            >
              <Mail className="h-3.5 w-3.5" /> Conversation
            </button>
          </div>
          {view === "record" && (
            <>
              <Button
                variant="secondary"
                onClick={() => window.print()}
                className="bg-white text-brand-700 hover:bg-white/90"
              >
                <Printer className="h-4 w-4" />
                Print / Save as PDF
              </Button>
              {canEdit && (exists || kind === "pre-arrival") && (
                <Button
                  variant="secondary"
                  onClick={save}
                  disabled={saving || (schemaMismatch && (frozen || !ackMismatch))}
                  className="bg-white text-brand-700 hover:bg-white/90"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  {frozen ? "Save care plan" : exists ? "Save changes" : "Create record"}
                </Button>
              )}
              {canEdit && exists && (
                <Button
                  variant="secondary"
                  onClick={() => setConfirmingDelete(true)}
                  className="bg-white/15 text-white hover:bg-white/25"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Save and Delete are already hidden without health.edit, but a form
          full of editable-looking fields still reads as one you can change.
          Said plainly instead. */}
      {view === "record" && canEdit && frozen && (
        <div className="no-print flex items-center gap-2 border-b border-border bg-secondary/50 px-6 py-2 text-sm text-muted-foreground">
          <Lock className="h-4 w-4 shrink-0" />
          Received by email, so these answers are locked. Only the care plan can be changed.
        </div>
      )}

      {view === "record" && !canEdit && (
        <div className="no-print border-b border-border bg-secondary/50 px-6 py-2 text-sm text-muted-foreground">
          Read-only — you can view this record but not change it.
        </div>
      )}

      {/* Record picker — only when there is a choice to make. A family shares
          one phone and Guest.phone is unique, so several people's screening
          forms legitimately land on one guest; each is its own record and the
          subject name is the only thing that tells them apart. */}
      {view === "record" && records.length > 1 && (
        <div className="no-print flex flex-wrap items-center gap-2 border-b border-border bg-secondary/40 px-6 py-3">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {records.length} records on this number
          </span>
          {records.map((r, i) => (
            <button
              key={r.id}
              onClick={() => openRecord(r)}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
                r.id === activeId
                  ? "border-brand-300 bg-brand-50 font-medium text-brand-800"
                  : "border-border bg-background text-muted-foreground hover:bg-secondary",
              )}
            >
              {r.subjectName ?? `Record ${i + 1}`}
              {r.hasDuplicate && (
                <Badge className="bg-amber-100 text-amber-900">Duplicate</Badge>
              )}
            </button>
          ))}
        </div>
      )}

      {/* The open record is about someone other than the guest whose page
          this is — worth saying plainly, since everything else on screen is
          headed with the guest's name. */}
      {view === "record" && activeRecord?.subjectName &&
        activeRecord.subjectName.trim().toLowerCase() !== guest?.fullName.trim().toLowerCase() && (
        <div className="no-print border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-900">
          This record is for <strong>{activeRecord.subjectName}</strong>, submitted from{" "}
          {guest?.fullName}&apos;s number.
        </div>
      )}

      {view === "record" && otherCount > 0 && (
        <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-secondary/50 px-6 py-2 text-sm text-muted-foreground">
          <span>
            This number also has {otherCount} {otherCount === 1 ? otherWords.one : otherWords.many}.
          </span>
          <button type="button" onClick={onOpenOtherRecords} className="font-medium text-brand-700 hover:underline">
            Open
          </button>
        </div>
      )}

      {view === "record" && activeRecord?.hasDuplicate && (
        <div className="no-print border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-900">
          More than one {words.form} was submitted for this person. Both are kept — decide
          whether the extra one is a correction or a second visit, then delete the one you don&apos;t want.
        </div>
      )}

      {confirmingDelete && (
        <Dialog open onClose={() => setConfirmingDelete(false)} title={`Delete ${words.one}`} className="md:max-w-sm">
          <div className="p-4 md:p-5">
            <p className="text-sm text-muted-foreground">
              This permanently deletes {guest?.fullName}&apos;s encrypted {words.one}. It cannot
              be undone — the {words.form} will need to be re-entered from scratch.
            </p>
            {error && <p className="mt-3 text-xs text-destructive">{error}</p>}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="outline"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={deleteRecord}
                disabled={deleting}
                className="w-full sm:w-auto"
              >
                {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                Delete record
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {view === "conversation" && (
        <div className="p-4 md:p-6">
          <div className="h-[70dvh]">
            <ConversationPanel guestId={guestId} guestName={guest?.fullName ?? ""} guestGender={guest?.gender} />
          </div>
        </div>
      )}

      <div className={cn("print-area space-y-5 p-6", view !== "record" && "hidden")}>
        {error && (
          <div className="no-print rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}
        {schemaMismatch && frozen && (
          <div className="no-print rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            This record was saved in an older format, so its fields show blank and it cannot be changed. The form
            email below is what the guest sent.
          </div>
        )}
        {schemaMismatch && !frozen && (
          <div className="no-print rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p className="font-medium">This record was saved in an older format.</p>
            <p className="mt-1">
              The form below shows blank fields — saving now will <strong>replace</strong> the
              original encrypted record, which cannot be recovered. Only proceed if you intend to
              re-enter it from scratch.
            </p>
            <label className="mt-2 flex items-center gap-2">
              <input
                type="checkbox"
                checked={ackMismatch}
                onChange={(e) => setAckMismatch(e.target.checked)}
              />
              I understand and want to replace the old record.
            </label>
          </div>
        )}
        {savedAt && (
          <div className="no-print rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">
            Saved at {savedAt}. Encrypted and written to the audit log.
          </div>
        )}
        {!exists && !savedAt && (
          <div className="no-print rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
            {kind === "pre-arrival"
              ? "No pre-arrival record yet — fill the screening below and save to create one."
              : "No complimentary record. These are created when a consultation form arrives."}
          </div>
        )}
        {updatedAt && (
          <p className="text-xs text-muted-foreground">
            Last updated {formatIST(updatedAt)}
          </p>
        )}

        {frozen && activeRecord?.formEmail && activeRecord.formEmail.details.length > 0 && (
          <Card className="p-5">
            <h3 className="mb-4 text-sm font-semibold text-foreground">Guest details on the form</h3>
            <dl className="grid gap-4 md:grid-cols-2">
              {activeRecord.formEmail.details.map((d) => (
                <Answer key={d.label} label={d.label} value={d.value} />
              ))}
            </dl>
          </Card>
        )}

        {(exists || kind === "pre-arrival") && HEALTH_SECTIONS.map((section) => (
          <Card key={section.title} className="p-5">
            <h3 className="mb-4 text-sm font-semibold text-foreground">
              {section.title}
            </h3>
            {frozen && !section.carePlan ? (
              // Written out rather than put in disabled inputs: a dropdown or a
              // date box shows blank for an answer it has no option for.
              <dl className="grid gap-4 md:grid-cols-2">
                {section.fields.map((f) => (
                  <Answer
                    key={f.key}
                    label={f.label}
                    value={answerText(f, record)}
                    wide={f.type === "textarea" || f.type === "checkboxGroup" || f.type === "boolWithDetails"}
                  />
                ))}
              </dl>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {section.fields.map((f) => (
                  <HealthField
                    key={f.key}
                    field={f}
                    record={record}
                    set={set}
                  />
                ))}
              </div>
            )}
          </Card>
        ))}

        {frozen && activeRecord?.formEmail && (
          <Card className="p-5">
            <h3 className="text-sm font-semibold text-foreground">Form email as received</h3>
            <p className="mb-3 mt-1 text-xs text-muted-foreground">
              {activeRecord.formEmail.subject} · {formatIST(activeRecord.formEmail.receivedAt)}
            </p>
            <div className="whitespace-pre-wrap break-words text-sm text-foreground">{activeRecord.formEmail.text}</div>
          </Card>
        )}
      </div>
    </div>
  );
}

function Answer({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn("space-y-1", wide && "md:col-span-2")}>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm text-foreground">{value || "—"}</dd>
    </div>
  );
}

/** A stored answer as text. A yes/no keeps its detail even when the answer is no. */
function answerText(field: FieldDef, record: HealthRecord): string {
  const value = record[field.key];
  if (field.type === "yesno") return value ? "Yes" : "No";
  if (field.type === "boolWithDetails") {
    const { flag, detail } = value as YesNoDetail;
    return [flag ? "Yes" : "No", detail].filter(Boolean).join(" — ");
  }
  if (field.type === "checkboxGroup") return (value as string[]).join(", ");
  if (field.type === "date" && value) return formatFormDate(value as string);
  return value as string;
}

function HealthField({
  field,
  record,
  set,
}: {
  field: FieldDef;
  record: HealthRecord;
  set: <K extends keyof HealthRecord>(k: K, v: HealthRecord[K]) => void;
}) {
  const value = record[field.key];
  const wide = field.type === "textarea" || field.type === "checkboxGroup" || field.type === "boolWithDetails";

  return (
    <label className={cn("block space-y-1", wide && "md:col-span-2")}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {field.label}
      </span>

      {field.type === "text" || field.type === "number" ? (
        <Input
          type={field.type === "number" ? "number" : "text"}
          value={value as string}
          onChange={(e) => set(field.key, e.target.value as never)}
        />
      ) : field.type === "date" ? (
        <Input
          type="date"
          value={value as string}
          onChange={(e) => set(field.key, e.target.value as never)}
        />
      ) : field.type === "textarea" ? (
        <Textarea
          value={value as string}
          onChange={(e) => set(field.key, e.target.value as never)}
        />
      ) : field.type === "yesno" ? (
        <Select
          value={(value as boolean) ? "yes" : "no"}
          onChange={(e) => set(field.key, (e.target.value === "yes") as never)}
        >
          <option value="no">No</option>
          <option value="yes">Yes</option>
        </Select>
      ) : field.type === "select" ? (
        <Select
          value={value as string}
          onChange={(e) => set(field.key, e.target.value as never)}
        >
          <option value="">—</option>
          {field.options?.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      ) : field.type === "checkboxGroup" ? (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {field.options?.map((o) => {
            const arr = (value as string[]) ?? [];
            const on = arr.includes(o);
            return (
              <button
                key={o}
                type="button"
                onClick={() =>
                  set(
                    field.key,
                    (on ? arr.filter((x) => x !== o) : [...arr, o]) as never,
                  )
                }
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  on
                    ? "border-brand-500 bg-brand-500 text-white"
                    : "border-border bg-background text-muted-foreground hover:bg-secondary",
                )}
              >
                {o}
              </button>
            );
          })}
        </div>
      ) : field.type === "boolWithDetails" ? (
        <BoolWithDetails
          value={value as YesNoDetail}
          onChange={(v) => set(field.key, v as never)}
        />
      ) : null}
    </label>
  );
}

function BoolWithDetails({
  value,
  onChange,
}: {
  value: YesNoDetail;
  onChange: (v: YesNoDetail) => void;
}) {
  return (
    <div className="space-y-2">
      <Select
        value={value.flag ? "yes" : "no"}
        onChange={(e) => onChange({ ...value, flag: e.target.value === "yes" })}
      >
        <option value="no">No</option>
        <option value="yes">Yes</option>
      </Select>
      {value.flag && (
        <Input
          value={value.detail}
          placeholder="Details…"
          onChange={(e) => onChange({ ...value, detail: e.target.value })}
        />
      )}
    </div>
  );
}
