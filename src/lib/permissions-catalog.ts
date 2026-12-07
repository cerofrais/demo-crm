/**
 * Human-readable descriptions of every permission, for the admin Permissions
 * page. Presentation only — `can()` in rbac.ts remains the single source of
 * truth for access decisions, and this file must never be consulted to make
 * one.
 *
 * Kept beside the permission list rather than inside rbac.ts so the
 * authorization table stays short and readable. A permission missing from
 * here still renders (falling back to its raw key), and a test asserts the
 * two lists stay in sync so a newly-added permission can't silently show up
 * undocumented.
 */
import type { Permission } from "./rbac";

export type PermissionGroup =
  | "Leads"
  | "Guests & health"
  | "Messaging"
  | "Documents"
  | "Catalogue"
  | "Rooms"
  | "Reporting"
  | "Administration";

export interface PermissionMeta {
  key: Permission;
  group: PermissionGroup;
  label: string;
  /** What holding this actually lets someone do, in plain terms. */
  description: string;
  /** Flagged in the UI — destructive or privacy-sensitive. */
  sensitive?: boolean;
}

export const PERMISSION_CATALOG: PermissionMeta[] = [
  // ── Leads ──────────────────────────────────────────────────────────────
  { key: "leads.view", group: "Leads", label: "View leads", description: "Open the Leads pipeline and see lead cards." },
  { key: "leads.manage", group: "Leads", label: "Manage all leads", description: "Create, edit, assign and move any lead through the pipeline." },
  { key: "leads.ownOnly", group: "Leads", label: "Own leads only", description: "Restricted to leads assigned to them, plus the unassigned queue." },
  { key: "leads.preBookingOnly", group: "Leads", label: "Pre-booking only", description: "Loses access to a lead once it reaches Booking Confirmed." },
  { key: "leads.consultationOnly", group: "Leads", label: "Consultation stage only", description: "Sees only leads currently in Doctor Consultation, org-wide." },
  { key: "leads.viewAllStages", group: "Leads", label: "View every stage", description: "Sees every column on the board (except the admin-only Staff lane) without gaining the right to change leads outside its own stage." },
  { key: "leads.doctorDecision", group: "Leads", label: "Record doctor decision", description: "Accept / Reject / Needs-phone-consult on a consultation-stage lead." },
  { key: "leads.consultationDone", group: "Leads", label: "Mark phone consultation done", description: "Use the 'Consultation done' button on a lead marked Needs phone consult. It records the call and accepts the lead, which until then cannot move to Payment Pending, Booking Confirmed or Converted." },
  { key: "leads.link", group: "Leads", label: "Link duplicate leads", description: "Join leads that turn out to be the same person reached on two numbers, so they move through the pipeline together, and put the whole set under one owner. Reassigns leads belonging to other staff, and searches every lead in the org rather than only your own.", sensitive: true },
  { key: "leads.delete", group: "Leads", label: "Delete leads", description: "Delete a lead, and permanently purge one from the Deleted Leads archive.", sensitive: true },
  { key: "leads.viewDeleted", group: "Leads", label: "Read the deleted-lead archive", description: "Open Deleted Leads and read a deleted ticket, including its message and call history, without being able to purge it.", sensitive: true },
  { key: "leads.viewStaffLane", group: "Leads", label: "See the Staff column", description: "See the Staff parking lane on the board. Moving leads into or out of it stays Admin-only.", sensitive: false },

  // ── Guests & health ────────────────────────────────────────────────────
  { key: "guests.view", group: "Guests & health", label: "View guests", description: "Search and open the Guests directory." },
  { key: "guests.delete", group: "Guests & health", label: "Delete guests", description: "Soft- or hard-delete a guest record and their history.", sensitive: true },
  { key: "health.view", group: "Guests & health", label: "View pre-arrival records", description: "Open the health records guests send before they arrive. Read-only on its own — changing or deleting one needs 'Edit pre-arrival records'. Also lets the role read any guest's conversation history.", sensitive: true },
  { key: "health.edit", group: "Guests & health", label: "Edit pre-arrival records", description: "Create, change or delete pre-arrival records. Separate from viewing so a read-only role can be shown records without being able to change them.", sensitive: true },

  { key: "clinical.view", group: "Guests & health", label: "View clinical forms", description: "Open the forms filled during a stay, and print or download them. Attached scans also need 'Medical documents'.", sensitive: true },
  { key: "clinical.edit", group: "Guests & health", label: "Fill clinical forms", description: "Start, fill, change and complete clinical forms, and attach scanned paper ones (which also needs 'Medical documents'). Needs 'View clinical forms' too. Only an Administrator can delete a form once it has been completed.", sensitive: true },
  { key: "uhid.issue", group: "Guests & health", label: "Issue UHIDs", description: "Use the 'Issue UHID' button, on a lead or on clinical forms. Changing one afterwards needs 'Correct a UHID'. Room check-in, recording a past stay and completing an admission form still issue one by themselves." },
  { key: "uhid.edit", group: "Guests & health", label: "Correct a UHID", description: "Change a UHID a guest already has. The old number may already be on printed forms; each change is recorded in the Activity Log.", sensitive: true },
  { key: "visits.view", group: "Guests & health", label: "Visit History page", description: "Open Visit History: every stay on the retreat's guest list, with names, phone numbers and emails.", sensitive: true },
  { key: "visits.onLead", group: "Guests & health", label: "Past visits on a lead", description: "See a guest's earlier stays on the lead's Details tab." },
  { key: "visits.export", group: "Guests & health", label: "Visit notes and download", description: "See the guest list's extra notes (reference, comments, retargeting and so on). With 'Visit History page', also download the list as a file.", sensitive: true },
  { key: "visits.edit", group: "Guests & health", label: "Correct visit history", description: "Change and save rows on Visit History. Changing the room or dates of a row that comes from a room booking changes the booking too, and also needs 'Manage rooms and stays'. Needs 'Visit History page'.", sensitive: true },

  // ── Messaging ──────────────────────────────────────────────────────────
  { key: "messaging.send", group: "Messaging", label: "Send messages", description: "Message one guest at a time — email, WhatsApp, click-to-call, edit/delete a sent message." },
  { key: "messaging.broadcast", group: "Messaging", label: "Send broadcasts", description: "Mass-send to many guests at once: WhatsApp broadcasts and bulk email. Does NOT include the Broadcast Status page — that is 'Watch broadcast status'.", sensitive: true },
  { key: "messaging.viewStatus", group: "Messaging", label: "Watch broadcast status", description: "Open Broadcast Status and follow a send's progress, without being able to start or cancel one.", sensitive: false },
  { key: "messaging.cloudApi", group: "Messaging", label: "Use the official WhatsApp number", description: "Send from the Cloud API number. It is the only number that has never been banned and everything outbound-first depends on it, so it is kept to senior staff.", sensitive: true },

  // ── Documents ──────────────────────────────────────────────────────────
  { key: "documents.medical", group: "Documents", label: "Medical documents", description: "Upload and read documents in the medical category.", sensitive: true },
  { key: "documents.private", group: "Documents", label: "Private resources", description: "See and attach restricted Resources files (internal rate cards, contracts). Hidden entirely from everyone else — they are not listed, not searchable, and cannot be attached even with a direct link.", sensitive: true },
  { key: "documents.operational", group: "Documents", label: "Operational documents", description: "Upload and read everyday operational documents and Resources." },

  // ── Catalogue ──────────────────────────────────────────────────────────
  { key: "packages.manage", group: "Catalogue", label: "Manage packages", description: "Create, edit and deactivate wellness packages." },
  { key: "packages.view", group: "Catalogue", label: "View packages", description: "See packages without being able to change them." },
  { key: "referrals.manage", group: "Catalogue", label: "Manage referrals", description: "Create and manage referral codes." },
  { key: "referrals.view", group: "Catalogue", label: "View referrals", description: "See referral codes without creating them." },
  { key: "templates.view", group: "Catalogue", label: "View message templates", description: "See message templates without editing them." },

  // ── Rooms ──────────────────────────────────────────────────────────────
  { key: "rooms.view", group: "Rooms", label: "View rooms and stays", description: "See the room board, who is in which room, and the movement report. Read-only." },
  { key: "rooms.manage", group: "Rooms", label: "Manage rooms and stays", description: "Book a stay for a guest, change dates and rooms, check guests in and out, record payments, generate invoices, and email the client their confirmation and updates. Checking a guest in moves their lead to Converted." },
  { key: "rooms.settings", group: "Rooms", label: "Billing settings", description: "The business name, GSTIN, tax rate, bank details and invoice numbering printed on every invoice.", sensitive: true },

  // ── Reporting ──────────────────────────────────────────────────────────
  { key: "dashboard.view", group: "Reporting", label: "View dashboard", description: "Org-wide numbers on the Dashboard page." },
  { key: "analytics.view", group: "Reporting", label: "View Analytics", description: "Open the Analytics page and its shared dashboards." },
  { key: "analytics.manage", group: "Reporting", label: "Change Analytics dashboards", description: "Create, edit and delete the dashboards everyone shares. Needs 'View Analytics' too." },
  { key: "reports.allStaff", group: "Reporting", label: "All-staff reports", description: "Reports across every staff member, plus Calls and the Activity Log." },
  { key: "calls.recording", group: "Reporting", label: "Play call recordings", description: "Listen to and download any call recording, and see every call on a guest or lead, not only their own. A rep can always play back a call they were on.", sensitive: true },
  { key: "reports.own", group: "Reporting", label: "Own reports", description: "Their own performance numbers only." },

  // ── Administration ─────────────────────────────────────────────────────
  { key: "users.manage", group: "Administration", label: "Manage users", description: "Create staff accounts, change roles, reset passwords, and open this page.", sensitive: true },
  { key: "users.view", group: "Administration", label: "View users", description: "See the staff list without changing anything." },
  { key: "ai.audit", group: "Administration", label: "AI audit log", description: "Read every AI prompt and output in the AI Audit trail.", sensitive: true },
  { key: "db.query", group: "Administration", label: "Ask the database", description: "Ask questions in plain English and read the answer straight from the database. Read-only, and health records, documents and WhatsApp credentials stay out of reach.", sensitive: true },
  { key: "whatsapp.manage", group: "Administration", label: "Manage WhatsApp numbers", description: "Onboard, reconnect and remove WhatsApp numbers, and manage auto-replies.", sensitive: true },
  { key: "whatsapp.view", group: "Administration", label: "View WhatsApp numbers", description: "See connected numbers without onboarding or removing them." },
  { key: "lead-assignment.view", group: "Administration", label: "View lead assignment", description: "See routing configuration without changing it." },
];

export const PERMISSION_GROUP_ORDER: PermissionGroup[] = [
  "Leads",
  "Guests & health",
  "Messaging",
  "Documents",
  "Catalogue",
  "Rooms",
  "Reporting",
  "Administration",
];

const BY_KEY = new Map(PERMISSION_CATALOG.map((p) => [p.key, p]));

/** Metadata for a permission, falling back to its raw key if undocumented. */
export function permissionMeta(key: Permission): PermissionMeta {
  return (
    BY_KEY.get(key) ?? {
      key,
      group: "Administration",
      label: key,
      description: "No description recorded for this permission yet.",
    }
  );
}
