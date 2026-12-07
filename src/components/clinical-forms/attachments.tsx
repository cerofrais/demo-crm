"use client";

/**
 * Files on a clinical form: scans of handwritten forms, and signed printouts.
 * They go up through the same signed-upload flow as every other document
 * (upload-url → PUT → confirm), filed as medical documents on the guest, so
 * documents.medical decides who can open them.
 */
import { useState } from "react";
import { Download, Eye, FileText, Loader2, Paperclip } from "lucide-react";
import { Button, Dialog, Input, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { formatIST } from "@/lib/utils";
import { CLINICAL_FORMS, type ClinicalFormType } from "@/lib/clinical-forms/definitions";
import {
  ATTACHMENT_ACCEPT,
  attachmentFilename,
  attachmentMimeType,
  attachmentProblem,
} from "@/lib/clinical-forms/editor";
import type { ClinicalAttachmentDTO, ClinicalFormDetailDTO, ClinicalFormSummaryDTO } from "@/lib/clinical-forms/types";

export async function uploadClinicalFile(
  form: { id: string; guestId: string; title: string; formDate: string },
  file: File,
): Promise<void> {
  const mimeType = attachmentMimeType(file);
  if (!mimeType) throw new Error(attachmentProblem(file) ?? "That file cannot be attached.");
  const scope = { category: "medical", mimeType, sizeBytes: file.size, guestId: form.guestId };

  const { url, storageKey } = await api.post<{ url: string; storageKey: string }>("/api/files/upload-url", {
    ...scope,
    filename: attachmentFilename(form, file.name),
  });
  const put = await fetch(url, { method: "PUT", body: file, headers: { "Content-Type": mimeType } });
  if (!put.ok) throw new Error(`Upload of ${file.name} failed (${put.status})`);

  // A refused duplicate name leaves the upload waiting, so a second file of the
  // same name is confirmed under a numbered one without sending it again.
  for (let attempt = 1; ; attempt++) {
    try {
      await api.post("/api/files/confirm", {
        ...scope,
        storageKey,
        filename: attachmentFilename(form, file.name, attempt),
        clinicalFormId: form.id,
      });
      return;
    } catch (e) {
      if ((e as { code?: string }).code !== "DUPLICATE_FILENAME" || attempt >= 30) throw e;
    }
  }
}

const humanSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function AttachmentList({ attachments }: { attachments: ClinicalAttachmentDTO[] }) {
  return (
    <ul className="divide-y divide-border">
      {attachments.map((a) => (
        <li key={a.id} className="flex items-center gap-2 py-2">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{a.filename}</div>
            <div className="text-xs text-muted-foreground">
              {humanSize(a.sizeBytes)} · {formatIST(a.createdAt, { dateStyle: "medium", timeStyle: "short" })}
            </div>
          </div>
          {a.inline && (
            <a
              href={`/api/files/${a.id}?inline=1`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 w-11 items-center justify-center rounded-md hover:bg-secondary"
              aria-label={`View ${a.filename}`}
              title="View"
            >
              <Eye className="h-4 w-4" />
            </a>
          )}
          <a
            href={`/api/files/${a.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-11 w-11 items-center justify-center rounded-md hover:bg-secondary"
            aria-label={`Download ${a.filename}`}
            title="Download"
          >
            <Download className="h-4 w-4" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The "Attach a file" button on an open form. */
export function AttachFileButton({
  form,
  onAttached,
  onError,
  label = "Attach a file",
}: {
  form: { id: string; guestId: string; title: string; formDate: string };
  /** Called after any upload succeeded, even if a later one failed. */
  onAttached: () => void;
  onError: (message: string | null) => void;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);

  async function pick(files: File[]) {
    if (!files.length) return;
    onError(files.map(attachmentProblem).find(Boolean) ?? null);
    if (files.some((f) => attachmentProblem(f))) return;
    setBusy(true);
    let uploaded = 0;
    try {
      for (const file of files) {
        await uploadClinicalFile(form, file);
        uploaded++;
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
      if (uploaded) onAttached();
    }
  }

  // `relative` keeps the hidden file input inside this button. Without it the
  // input is placed against the page, far down a long form, and the page gets a
  // second scrollbar.
  return (
    <label
      className={`relative inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-4 text-sm font-medium hover:bg-secondary focus-within:ring-2 focus-within:ring-ring lg:h-9 ${busy ? "pointer-events-none opacity-50" : ""}`}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
      {busy ? "Uploading…" : label}
      <input
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        className="sr-only"
        disabled={busy}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void pick(files);
        }}
      />
    </label>
  );
}

/**
 * File a handwritten paper form as a record of its own — mostly for stays from
 * before the CRM held these. The record is completed only once every file is
 * up; a partial upload leaves a draft to finish or delete.
 */
export function ScanDialog({
  guest,
  today,
  onClose,
  onDone,
}: {
  guest: { id: string; fullName: string };
  today: string;
  onClose: () => void;
  /** `problem` is set when the record exists but is not complete. */
  onDone: (formId: string, problem: string | null) => void;
}) {
  const [formType, setFormType] = useState<ClinicalFormType | "">("");
  const [formDate, setFormDate] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const problem = files.map(attachmentProblem).find(Boolean) ?? null;
  const ready = formType !== "" && formDate !== "" && formDate <= today && files.length > 0 && !problem;

  async function submit() {
    const def = CLINICAL_FORMS.find((f) => f.type === formType);
    if (!def || !ready) return;
    setError(null);
    setProgress("Creating the record…");
    let record: ClinicalFormSummaryDTO;
    try {
      record = await api.post<ClinicalFormSummaryDTO>(`/api/guests/${guest.id}/clinical-forms`, {
        formType: def.type,
        source: "scan",
        formDate,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the record");
      setProgress(null);
      return;
    }

    const target = { id: record.id, guestId: guest.id, title: def.title, formDate };
    let uploaded = 0;
    try {
      for (const file of files) {
        setProgress(`Uploading ${uploaded + 1} of ${files.length}…`);
        await uploadClinicalFile(target, file);
        uploaded++;
      }
      setProgress("Finishing…");
      const detail = await api.get<ClinicalFormDetailDTO>(`/api/clinical-forms/${record.id}`);
      await api.post(`/api/clinical-forms/${record.id}/status`, {
        action: "complete",
        expectedUpdatedAt: detail.updatedAt,
      });
      onDone(record.id, null);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Upload failed";
      if (uploaded === 0) {
        // Nothing was filed, so leave no empty record behind.
        await api.delete(`/api/clinical-forms/${record.id}`).catch(() => {});
        setError(reason);
        setProgress(null);
        return;
      }
      onDone(
        record.id,
        `${uploaded} of ${files.length} files were attached (${reason}). The record is still a draft: attach the rest, then mark it completed.`,
      );
    }
  }

  return (
    <Dialog open onClose={() => !progress && onClose()} title="Attach a scanned form" className="md:max-w-md">
      <div className="space-y-4 p-4 md:p-5">
        <p className="text-sm text-muted-foreground">
          For a form filled in by hand. It is filed under <strong>{guest.fullName}</strong>.
        </p>
        <label className="block space-y-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Which form</span>
          <Select value={formType} disabled={!!progress} onChange={(e) => setFormType(e.target.value as ClinicalFormType)}>
            <option value="">Choose a form…</option>
            {[...CLINICAL_FORMS]
              .sort((a, b) => a.order - b.order)
              .map((f) => (
                <option key={f.type} value={f.type}>
                  {f.title}
                </option>
              ))}
          </Select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Date written on the form</span>
          <Input type="date" value={formDate} max={today} disabled={!!progress} onChange={(e) => setFormDate(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Pages (PDF or photos, 25 MB each)
          </span>
          <input
            type="file"
            multiple
            accept={ATTACHMENT_ACCEPT}
            disabled={!!progress}
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            className="block w-full text-sm file:mr-3 file:min-h-[44px] file:rounded-md file:border file:border-border file:bg-secondary file:px-3 file:text-sm"
          />
        </label>
        {formDate > today && <p className="text-sm text-destructive">The date cannot be in the future.</p>}
        {(problem || error) && <p className="text-sm text-destructive">{problem ?? error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          {progress && (
            <span className="text-sm text-muted-foreground sm:mr-auto" role="status">
              {progress}
            </span>
          )}
          <Button variant="outline" onClick={onClose} disabled={!!progress}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!ready || !!progress}>
            {progress && <Loader2 className="h-4 w-4 animate-spin" />}
            Attach
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
