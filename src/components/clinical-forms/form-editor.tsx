"use client";

/** One clinical form: fill it, save it, sign it off, print it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  Download,
  Loader2,
  Printer,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { Badge, Button, Card, Dialog } from "@/components/ui";
import { api } from "@/lib/client";
import { cn, formatIST } from "@/lib/utils";
import { istDate } from "@/lib/stay-billing";
import {
  clinicalFormDefinition,
  type ClinicalAnswer,
  type ClinicalAnswers,
} from "@/lib/clinical-forms/definitions";
import { answersFingerprint, formatFormDate, pruneAnswers } from "@/lib/clinical-forms/editor";
import type { ClinicalFormDetailDTO, ClinicalGuestDTO } from "@/lib/clinical-forms/types";
import { ClinicalFieldInput } from "./fields";
import { AttachFileButton, AttachmentList } from "./attachments";

export interface ClinicalPermissions {
  canEdit: boolean;
  /** May upload medical documents. */
  canAttach: boolean;
  canIssueUhid: boolean;
  canEditUhid: boolean;
  canViewPreArrival: boolean;
  isAdmin: boolean;
}

const stamp = (iso: string) => formatIST(iso, { dateStyle: "medium", timeStyle: "short" });

export function StatusBadge({ status }: { status: "draft" | "completed" }) {
  return status === "completed" ? (
    <Badge className="bg-emerald-100 text-emerald-900">Completed</Badge>
  ) : (
    <Badge className="bg-amber-100 text-amber-900">Draft</Badge>
  );
}

export function FormEditor({
  formId,
  guest,
  permissions,
  initialNotice,
  onBack,
  onChanged,
  onDeleted,
  onDirtyChange,
}: {
  formId: string;
  guest: ClinicalGuestDTO;
  permissions: ClinicalPermissions;
  /** Something to tell the user on arrival (a half-finished scan upload). */
  initialNotice: string | null;
  onBack: () => void;
  /** Something the forms list shows has changed. */
  onChanged: () => void;
  onDeleted: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [form, setForm] = useState<ClinicalFormDetailDTO | null>(null);
  const [answers, setAnswers] = useState<ClinicalAnswers>({});
  const [savedPrint, setSavedPrint] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialNotice);
  const [notice, setNotice] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState<"save" | "status" | "delete" | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The PDF to open by hand when the browser would not open it itself.
  const [blockedPdf, setBlockedPdf] = useState<string | null>(null);
  // Remounts the fields after a reload, so folded entries start over.
  const [loadCount, setLoadCount] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  // One write at a time. A second one sent before the first returned would
  // quote the old version and be told that somebody else had changed the form.
  const writing = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const detail = await api.get<ClinicalFormDetailDTO>(`/api/clinical-forms/${formId}`);
      setForm(detail);
      setAnswers(detail.answers);
      setSavedPrint(answersFingerprint(detail.answers));
      setStale(false);
      setLoadCount((n) => n + 1);
    } catch (e) {
      // No editor at all: a form that failed to load must never be shown as an
      // empty one that could be saved over the real record.
      setForm(null);
      setLoadError(e instanceof Error ? e.message : "Failed to load the form");
    }
  }, [formId]);

  useEffect(() => {
    void load();
  }, [load]);

  const def = form ? clinicalFormDefinition(form.formType) : null;
  const isScan = form?.source === "scan";
  const readOnly = !permissions.canEdit;
  const currentPrint = useMemo(() => answersFingerprint(answers), [answers]);
  const dirty = !!form && !readOnly && !isScan && currentPrint !== savedPrint;
  const today = istDate(new Date());

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  /** Take what a write returned. What is on screen stays as it is: somebody may
   *  have carried on typing while it was in flight. */
  function adopt(detail: ClinicalFormDetailDTO) {
    setForm(detail);
    setSavedPrint(answersFingerprint(detail.answers));
    onChanged();
  }

  function report(e: unknown, fallback: string) {
    if ((e as { code?: string }).code === "STALE") setStale(true);
    setError(e instanceof Error ? e.message : fallback);
  }

  /** Save if there is anything to save. Null means it failed. */
  async function save(): Promise<ClinicalFormDetailDTO | null> {
    if (!form || writing.current) return null;
    if (!dirty) return form;
    writing.current = true;
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const detail = await api.patch<ClinicalFormDetailDTO>(`/api/clinical-forms/${form.id}`, {
        answers: pruneAnswers(answers),
        expectedUpdatedAt: form.updatedAt,
      });
      adopt(detail);
      setNotice(`Saved at ${formatIST(new Date(), { timeStyle: "medium" })}.`);
      return detail;
    } catch (e) {
      report(e, "Failed to save");
      return null;
    } finally {
      writing.current = false;
      setBusy(null);
    }
  }

  async function setStatus(action: "complete" | "reopen") {
    if (
      action === "reopen" &&
      !window.confirm("Reopen this completed form? It goes back to draft. The completed version is kept in the record.")
    ) {
      return;
    }
    const saved = await save();
    if (!saved) return;
    writing.current = true;
    setBusy("status");
    setError(null);
    try {
      adopt(
        await api.post<ClinicalFormDetailDTO>(`/api/clinical-forms/${saved.id}/status`, {
          action,
          expectedUpdatedAt: saved.updatedAt,
        }),
      );
      setNotice(action === "complete" ? "Marked as completed." : "Reopened as a draft.");
    } catch (e) {
      report(e, "Could not change the status");
    } finally {
      writing.current = false;
      setBusy(null);
    }
  }

  /** The PDF prints what is stored, so unsaved changes are saved first. */
  async function openPdf(download: boolean) {
    if (!form) return;
    const url = `/api/clinical-forms/${form.id}/pdf${download ? "?download=1" : ""}`;
    setBlockedPdf(null);
    // The tab has to be opened during the click; after a save the browser would
    // treat it as a pop-up.
    const tab = download ? null : window.open("", "_blank");
    if (tab) tab.opener = null;
    if (!(await save())) {
      tab?.close();
      return;
    }
    if (download) {
      const link = document.createElement("a");
      link.href = url;
      link.download = "";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } else if (tab) {
      tab.location.href = url;
    } else {
      setBlockedPdf(url);
    }
  }

  async function remove() {
    if (!form) return;
    setBusy("delete");
    setError(null);
    try {
      await api.delete(`/api/clinical-forms/${form.id}${form.everCompleted ? "?confirm=completed" : ""}`);
      onDirtyChange(false);
      onDeleted();
    } catch (e) {
      report(e, "Failed to delete");
      setConfirmingDelete(false);
    } finally {
      setBusy(null);
    }
  }

  /** Only the file list: taking a newer version number here would let the next
   *  save overwrite somebody else's changes unseen. */
  async function refreshAttachments() {
    try {
      const detail = await api.get<ClinicalFormDetailDTO>(`/api/clinical-forms/${formId}`);
      setForm((f) => f && { ...f, attachments: detail.attachments, attachmentCount: detail.attachmentCount });
      onChanged();
    } catch (e) {
      report(e, "Attached, but the list could not be refreshed");
    }
  }

  // Ctrl/Cmd+S saves, as a doctor on a laptop will expect.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return;
      if (!root.current || root.current.offsetParent === null) return;
      e.preventDefault();
      void saveRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const backButton = (
    <button type="button" onClick={onBack} className="flex min-h-[44px] items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeft className="h-4 w-4" /> All forms for {guest.fullName}
    </button>
  );

  if (loadError) {
    return (
      <div className="space-y-3 p-4 md:p-6">
        {backButton}
        <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {loadError}
        </div>
        <Button variant="outline" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!form || !def) {
    return (
      <div className="flex h-full items-center justify-center p-10 text-muted-foreground">
        {form ? "This version of the app does not know this kind of form." : <Loader2 className="h-6 w-6 animate-spin" />}
      </div>
    );
  }

  const canDelete = permissions.canEdit && (!form.everCompleted || permissions.isAdmin);
  const completeBlocked = isScan && form.attachmentCount === 0;
  const jumpTo = (key: string) =>
    document.getElementById(`clinical-section-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const attachmentsCard = (
    <Card className="p-4 md:p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {isScan ? "Scanned pages" : "Attached files"} {form.attachmentCount > 0 && `(${form.attachmentCount})`}
        </h3>
        {permissions.canEdit && permissions.canAttach && (
          <AttachFileButton
            form={{ id: form.id, guestId: form.guestId, title: def.title, formDate: form.formDate }}
            onAttached={() => void refreshAttachments()}
            onError={setError}
          />
        )}
      </div>
      {def.needsSignature && !isScan && (
        <p className="mb-2 text-sm text-muted-foreground">
          The guest signs on paper: print this form, have it signed, and attach the signed copy here.
        </p>
      )}
      {form.attachments === null ? (
        <p className="text-sm text-muted-foreground">
          {form.attachmentCount === 0 ? "No files attached." : "You do not have access to medical documents."}
        </p>
      ) : form.attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No files attached.</p>
      ) : (
        <AttachmentList attachments={form.attachments} />
      )}
    </Card>
  );

  return (
    <div ref={root}>
      <div className="sticky top-0 z-10 space-y-2 border-b border-border bg-background px-4 pb-2 pt-1 md:px-6">
        {backButton}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{def.title}</h2>
              <StatusBadge status={form.status} />
              {isScan && <Badge className="bg-secondary text-secondary-foreground">Scanned paper</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">
              {guest.fullName} · {guest.uhid ?? "No UHID yet"} · {formatFormDate(form.formDate)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dirty && (
              <span className="text-xs font-medium text-amber-700" role="status">
                Unsaved changes
              </span>
            )}
            {permissions.canEdit && !isScan && (
              <Button onClick={() => void save()} disabled={!dirty || !!busy || stale}>
                {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save
              </Button>
            )}
            {permissions.canEdit &&
              (form.status === "draft" ? (
                <Button
                  variant="secondary"
                  onClick={() => void setStatus("complete")}
                  disabled={!!busy || stale || completeBlocked}
                  title={completeBlocked ? "Attach the scanned pages first" : undefined}
                >
                  <CheckCircle2 className="h-4 w-4" /> Mark completed
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => void setStatus("reopen")} disabled={!!busy || stale}>
                  <RotateCcw className="h-4 w-4" /> Reopen
                </Button>
              ))}
            {/* A scan IS its attached pages; there is nothing to typeset. */}
            {!isScan && (
              <div className="flex gap-1" role="group" aria-label="Print / Download">
                <Button variant="outline" onClick={() => void openPdf(false)} disabled={!!busy || (dirty && stale)}>
                  <Printer className="h-4 w-4" /> Print
                </Button>
                <Button variant="outline" onClick={() => void openPdf(true)} disabled={!!busy || (dirty && stale)}>
                  <Download className="h-4 w-4" /> Download
                </Button>
              </div>
            )}
            {canDelete && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setConfirmingDelete(true)}
                disabled={!!busy}
                aria-label="Delete this form"
                title="Delete this form"
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        {!isScan && def.sections.length > 2 && (
          <nav aria-label="Sections" className="flex gap-1.5 overflow-x-auto pb-1">
            {def.sections.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => jumpTo(s.key)}
                className="min-h-[32px] shrink-0 rounded-full border border-border px-3 text-xs text-muted-foreground hover:bg-secondary"
              >
                {s.title}
              </button>
            ))}
          </nav>
        )}
        {error && (
          <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
            {stale && (
              <button
                type="button"
                className="ml-2 font-medium underline"
                onClick={() => {
                  if (!dirty || window.confirm("Reload their version? The changes on your screen will be lost.")) {
                    setError(null);
                    void load();
                  }
                }}
              >
                Reload the form
              </button>
            )}
          </div>
        )}
        {blockedPdf && (
          <div className="rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">
            Your browser blocked the new tab.{" "}
            <a href={blockedPdf} target="_blank" rel="noopener noreferrer" className="font-medium underline">
              Open the PDF
            </a>
          </div>
        )}
        {notice && !error && !dirty && (
          <div role="status" className="rounded-md bg-brand-50 px-3 py-1.5 text-sm text-brand-800">
            {notice}
          </div>
        )}
      </div>

      <div className="space-y-4 p-4 md:p-6">
        {readOnly && (
          <p className="rounded-md bg-secondary/50 px-3 py-2 text-sm text-muted-foreground">
            Read-only — you can view this form but not change it.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Started by {form.createdByName} on {stamp(form.createdAt)}
          {form.updatedAt !== form.createdAt && ` · last changed by ${form.updatedByName} on ${stamp(form.updatedAt)}`}
          {form.status === "completed" && form.completedAt && ` · completed by ${form.completedByName} on ${stamp(form.completedAt)}`}
        </p>
        {form.status === "completed" && permissions.canEdit && !isScan && (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            This form is completed and part of the medical record. A change you save is recorded, and the earlier
            version is kept.
          </p>
        )}
        {form.revisions.length > 0 && (
          <details className="text-sm text-muted-foreground">
            <summary className="cursor-pointer">
              Changed after completion ({form.revisions.length}) — earlier versions are kept
            </summary>
            <ul className="mt-1 list-inside list-disc text-xs">
              {form.revisions.map((r) => (
                <li key={r.id}>
                  {r.savedByName}, {stamp(r.createdAt)}
                </li>
              ))}
            </ul>
          </details>
        )}

        {isScan && attachmentsCard}

        {!isScan &&
          def.sections.map((section) => (
            <Card key={`${section.key}:${loadCount}`} id={`clinical-section-${section.key}`} className="scroll-mt-44 p-4 md:p-5">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{section.title}</h3>
                {section.audience && (
                  <Badge
                    className={cn(
                      section.audience === "guest" ? "bg-sky-100 text-sky-900" : "bg-brand-100 text-brand-800",
                    )}
                  >
                    {section.audience === "guest" ? "For the guest" : "For the doctor"}
                  </Badge>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {section.fields.map((field) => (
                  <ClinicalFieldInput
                    key={field.key}
                    field={field}
                    value={answers[field.key]}
                    readOnly={readOnly}
                    today={today}
                    onChange={(v: ClinicalAnswer) => setAnswers((a) => ({ ...a, [field.key]: v }))}
                  />
                ))}
              </div>
            </Card>
          ))}

        {!isScan && attachmentsCard}

        {/* A second Save where a long form ends, so nobody scrolls back up. */}
        {permissions.canEdit && !isScan && (
          <div className="flex justify-end">
            <Button onClick={() => void save()} disabled={!dirty || !!busy || stale}>
              {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save
            </Button>
          </div>
        )}
      </div>

      {confirmingDelete && (
        <Dialog
          open
          onClose={() => setConfirmingDelete(false)}
          title={form.everCompleted ? "Delete a completed record" : "Delete draft"}
          className="md:max-w-sm"
        >
          <div className="p-4 md:p-5">
            <p className="text-sm text-muted-foreground">
              {form.everCompleted
                ? `This ${def.title} has been completed and is part of ${guest.fullName}'s medical record. Deleting it also deletes its earlier versions. It cannot be undone.`
                : `This permanently deletes the draft ${def.title} for ${guest.fullName}. It cannot be undone.`}
            </p>
            {form.attachmentCount > 0 && (
              <p className="mt-2 text-sm text-muted-foreground">
                Its {form.attachmentCount} attached file(s) are not deleted; they stay in the guest&apos;s documents.
              </p>
            )}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setConfirmingDelete(false)} disabled={busy === "delete"}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => void remove()} disabled={busy === "delete"}>
                {busy === "delete" && <Loader2 className="h-4 w-4 animate-spin" />}
                {form.everCompleted ? "Delete medical record" : "Delete draft"}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
