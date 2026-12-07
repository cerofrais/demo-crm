"use client";

/** One guest's clinical forms: starting another, then what is on file. */
import { useState } from "react";
import { FilePlus2, FileText, HeartPulse, Loader2, Paperclip, Printer, ScanLine, Stethoscope } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";
import { api } from "@/lib/client";
import { CLINICAL_FORMS, type ClinicalFormDefinition } from "@/lib/clinical-forms/definitions";
import { formatFormDate } from "@/lib/clinical-forms/editor";
import type { RecordsSection } from "@/lib/health";
import type { ClinicalFormSummaryDTO, ClinicalGuestFormsDTO } from "@/lib/clinical-forms/types";
import { StatusBadge, type ClinicalPermissions } from "./form-editor";
import { EditUhid, IssueUhid } from "@/components/guests/guest-history";

const ORDERED = [...CLINICAL_FORMS].sort((a, b) => a.order - b.order);

const blankPdf = (type: string) => `/api/clinical-forms/blank/${type}/pdf`;

export function GuestForms({
  data,
  permissions,
  onOpen,
  onCreated,
  onAttachScan,
  onOpenRecords,
  onUhidIssued,
}: {
  data: ClinicalGuestFormsDTO;
  permissions: ClinicalPermissions;
  onOpen: (formId: string) => void;
  onCreated: (formId: string) => void;
  onAttachScan: () => void;
  onOpenRecords: (section: RecordsSection) => void;
  onUhidIssued: () => void;
}) {
  const { guest, forms } = data;
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(def: ClinicalFormDefinition) {
    setStarting(def.type);
    setError(null);
    try {
      const created = await api.post<ClinicalFormSummaryDTO>(`/api/guests/${guest.id}/clinical-forms`, {
        formType: def.type,
      });
      onCreated(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the form");
    } finally {
      setStarting(null);
    }
  }

  const onFile = ORDERED.map((def) => ({ def, rows: forms.filter((f) => f.formType === def.type) })).filter(
    (g) => g.rows.length > 0,
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-brand-700 px-4 py-4 text-white md:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{guest.fullName}</h2>
          <div className="text-sm text-white/80">
            <span className="font-medium text-white">{guest.uhid ?? "No UHID yet"}</span>
            {guest.phone && ` · ${guest.phone}`}
            {guest.age != null && ` · ${guest.age} yrs`}
            {guest.gender && ` · ${guest.gender}`}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!guest.uhid && permissions.canIssueUhid && <IssueUhid guestId={guest.id} onIssued={onUhidIssued} />}
          {guest.uhid && permissions.canEditUhid && (
            <EditUhid key={guest.uhid} guestId={guest.id} uhid={guest.uhid} onChanged={onUhidIssued} />
          )}
          {guest.preArrivalCount > 0 && (
            <Button variant="secondary" onClick={() => onOpenRecords("pre-arrival")} className="bg-white/15 text-white hover:bg-white/25">
              <HeartPulse className="h-4 w-4" /> Pre-arrival record
            </Button>
          )}
          {guest.complimentaryCount > 0 && (
            <Button variant="secondary" onClick={() => onOpenRecords("complimentary")} className="bg-white/15 text-white hover:bg-white/25">
              <Stethoscope className="h-4 w-4" /> Complimentary record
            </Button>
          )}
          {permissions.canEdit && permissions.canAttach && (
            <Button variant="secondary" onClick={onAttachScan} className="bg-white text-brand-700 hover:bg-white/90">
              <ScanLine className="h-4 w-4" /> Attach a scanned form
            </Button>
          )}
        </div>
      </div>

      {guest.otherPeopleOnCard.length > 0 && (
        <div role="alert" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 md:px-6">
          This guest card also holds pre-arrival records for <strong>{guest.otherPeopleOnCard.join(", ")}</strong>.
          Forms here are filed under <strong>{guest.fullName}</strong> and prefilled only with their own details. Do
          not use this card for anyone else — they need a guest card of their own.
        </div>
      )}

      <div className="space-y-6 p-4 md:p-6">
        {!permissions.canEdit && (
          <p className="rounded-md bg-secondary/50 px-3 py-2 text-sm text-muted-foreground">
            Read-only — you can view these forms but not fill or change them.
          </p>
        )}
        {error && (
          <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}

        <section aria-labelledby="start-a-form">
          <h3 id="start-a-form" className="mb-2 text-sm font-semibold">
            {permissions.canEdit ? "Fill a new form" : "Form types"}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
            {ORDERED.map((def) => {
              const existing = forms.filter((f) => f.formType === def.type);
              // A form a guest normally has one of opens the one on file;
              // starting a second is still possible, just not the big button.
              const openExisting = !def.typicallyMultiple && existing.length > 0;
              return (
                <Card key={def.type} className="flex flex-col justify-between gap-2 p-3">
                  <div>
                    <div className="text-sm font-medium">{def.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {existing.length ? `${existing.length} on file` : "None yet"}
                      {def.needsSignature && " · guest signs"}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {openExisting && (
                      <Button onClick={() => onOpen(existing[0].id)}>Open</Button>
                    )}
                    {permissions.canEdit && (
                      <Button
                        variant={openExisting ? "ghost" : "secondary"}
                        onClick={() => void start(def)}
                        disabled={starting !== null}
                      >
                        {starting === def.type ? <Loader2 className="h-4 w-4 animate-spin" /> : <FilePlus2 className="h-4 w-4" />}
                        {openExisting ? "Start another" : "Start"}
                      </Button>
                    )}
                    <a
                      href={blankPdf(def.type)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto inline-flex min-h-[44px] items-center text-xs text-brand-700 hover:underline lg:min-h-[32px]"
                    >
                      Blank form
                    </a>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="forms-on-file">
          <h3 id="forms-on-file" className="mb-2 text-sm font-semibold">
            Forms on file ({forms.length})
          </h3>
          {onFile.length === 0 && <p className="text-sm text-muted-foreground">No clinical forms yet.</p>}
          <div className="space-y-3">
            {onFile.map(({ def, rows }) => (
              <Card key={def.type} className="overflow-hidden">
                <div className="border-b border-border bg-secondary/40 px-3 py-2 text-sm font-medium">{def.title}</div>
                <ul className="divide-y divide-border">
                  {rows.map((f) => (
                    <li key={f.id} className="flex items-center gap-1 pr-2">
                      <button
                        type="button"
                        onClick={() => onOpen(f.id)}
                        className="flex min-h-[52px] min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-secondary/60"
                      >
                        <FileText className="h-4 w-4 shrink-0 text-brand-600" />
                        <span className="text-sm font-medium">{formatFormDate(f.formDate)}</span>
                        <StatusBadge status={f.status} />
                        {f.source === "scan" && <Badge className="bg-secondary text-secondary-foreground">Scanned</Badge>}
                        {f.attachmentCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground" title="Attached files">
                            <Paperclip className="h-3 w-3" /> {f.attachmentCount}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">
                          {f.source === "scan" ? "Attached" : "Filled"} by {f.createdByName}
                          {f.updatedByName !== f.createdByName && ` · last by ${f.updatedByName}`}
                        </span>
                      </button>
                      {f.source === "software" && (
                        <a
                          href={`/api/clinical-forms/${f.id}/pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Print / Download"
                          aria-label={`Print or download ${def.title} of ${formatFormDate(f.formDate)}`}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <Printer className="h-4 w-4" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
