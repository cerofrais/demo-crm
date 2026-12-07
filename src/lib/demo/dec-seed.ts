"use client";

/**
 * Seed data for the features merged from main in December 2026: the room
 * book, stays and their billing, visit history, clinical forms, saved
 * analytics dashboards, resource links, attendance and billing settings.
 *
 * Built on first use from the leads and guests the base seed already made,
 * so a stay belongs to a real guest and a visit lines up with a real booking
 * — the pages read as one business rather than four unrelated fixtures.
 */
import type { DemoData } from "./types";

export type RoomCategory = "premium" | "executive";
export type StayStatus = "booked" | "checked_in" | "checked_out" | "cancelled";

export interface DemoRoom {
  code: string;
  category: RoomCategory;
  /** Which corridor it is on — the board groups by this. */
  wing: string;
  status: "ready" | "blocked" | "maintenance" | "notready";
  note: string | null;
  hkNote: string | null;
  ratePerNightPaise: number;
}

export interface DemoStayPerson {
  who: "guest" | "companion";
  guestId: string | null;
  name: string;
  gender: string | null;
  checkIn: string;
  checkOut: string;
  arrivedAt: string | null;
  leftAt: string | null;
}

export interface DemoPayment {
  id: string;
  amountPaise: number;
  method: "cash" | "card" | "upi" | "bank_transfer";
  reference: string | null;
  paidAt: string;
  receivedByName: string;
}

export interface DemoStay {
  id: string;
  reference: string;
  guestId: string;
  enquiryId: string | null;
  recordOnly: boolean;
  roomCode: string;
  roomCategory: RoomCategory;
  occupancy: "single" | "double";
  companionName: string | null;
  companionGuestId: string | null;
  companionGender: string | null;
  checkIn: string;
  checkOut: string;
  status: StayStatus;
  tentative: boolean;
  pickupMode: "self" | "tre";
  pickupAt: string | null;
  pickupLocation: string | null;
  dropMode: "self" | "tre";
  dropAt: string | null;
  dropLocation: string | null;
  ratePerNightPaise: number;
  discountPct: number;
  extras: { label: string; amountPaise: number; quantity: number }[];
  note: string | null;
  invoiceNumber: string | null;
  revision: number;
  notifiedRevision: number;
  lastNotifiedAt: string | null;
  guestArrivedAt: string | null;
  guestLeftAt: string | null;
  companionArrivedAt: string | null;
  companionLeftAt: string | null;
  payments: DemoPayment[];
  history: { id: string; at: string; byName: string; what: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface DemoVisit {
  id: string;
  guestId: string | null;
  guestName: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  city: string | null;
  arrivalDate: string | null;
  departureDate: string | null;
  nights: number | null;
  dayVisit: boolean;
  didNotArrive: boolean;
  occupancy: string | null;
  roomCode: string | null;
  roomCategory: RoomCategory | null;
  stayId: string | null;
  paymentType: string | null;
  age: number | null;
  gender: string | null;
  editedByName: string | null;
  source: string;
  createdAt: string;
}

export interface DemoClinicalForm {
  id: string;
  guestId: string;
  guestName: string;
  stayId: string | null;
  type: string;
  status: "draft" | "submitted" | "signed_off";
  answers: Record<string, unknown>;
  filledByName: string;
  signedOffByName: string | null;
  signedOffAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DemoDashboard {
  id: string;
  name: string;
  description: string | null;
  widgets: Record<string, unknown>[];
  createdByName: string;
  updatedByName: string | null;
  updatedAt: string;
}

export interface DemoResourceLink {
  id: string;
  folderId: string | null;
  title: string;
  url: string;
  note: string | null;
  createdByName: string;
  createdAt: string;
}

export interface DemoAttendanceDay {
  empCode: string;
  name: string;
  day: string;
  firstIn: string | null;
  lastOut: string | null;
  minutes: number;
  status: "present" | "absent" | "half_day" | "leave";
}

export interface DemoDec {
  rooms: DemoRoom[];
  stays: DemoStay[];
  visits: DemoVisit[];
  clinicalForms: DemoClinicalForm[];
  dashboards: DemoDashboard[];
  resourceFolders: { id: string; name: string; parentId: string | null }[];
  resourceLinks: DemoResourceLink[];
  attendance: DemoAttendanceDay[];
  billing: {
    gstRatePct: number;
    legalName: string;
    gstin: string;
    address: string;
    invoicePrefix: string;
    nextInvoiceNo: number;
  };
  /** Admin edits on the Permissions page; empty means the code defaults. */
  roleAccess: Record<string, string[]>;
  stageVisibility: Record<string, string[]>;
  permissionMatrix: Record<string, string[]>;
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Deterministic pick, so the demo looks the same on every fresh load. */
const pick = <T,>(arr: T[], n: number): T => arr[Math.abs(n) % arr.length]!;

const NATIONALITIES = ["Indian", "Indian", "Indian", "British", "German", "Emirati", "Singaporean", "American"];
const PAYMENT_TYPES = ["paid", "paid", "paid", "complimentary", "gift_voucher"];

export function buildDec(db: DemoData): DemoDec {
  const now = Date.now();

  // ---- The room book -------------------------------------------------------
  const rooms: DemoRoom[] = [];
  for (let i = 1; i <= 8; i++) {
    rooms.push({ code: `P${String(i).padStart(2, "0")}`, category: "premium", wing: "Garden wing", status: i === 3 ? "maintenance" : "ready", note: i === 3 ? "Shower being retiled" : null, hkNote: null, ratePerNightPaise: 1_200_000 });
  }
  for (let i = 1; i <= 10; i++) {
    rooms.push({ code: `E${String(i).padStart(2, "0")}`, category: "executive", wing: i <= 5 ? "Lake wing" : "Courtyard wing", status: i === 10 ? "blocked" : "ready", note: i === 10 ? "Held for management" : null, hkNote: i === 2 ? "Turn-down done" : null, ratePerNightPaise: 850_000 });
  }

  // ---- Stays ---------------------------------------------------------------
  // Drawn from leads that actually reached a booking, so a stay opens from the
  // lead it came from rather than belonging to nobody.
  const booked = db.enquiries
    .filter((e) => !e.deletedAt && ["booking_confirmed", "converted", "payment_received"].includes(e.stage))
    .slice(0, 14);
  const stays: DemoStay[] = [];
  booked.forEach((e, i) => {
    const guest = db.guests.find((g) => g.id === e.guestId);
    if (!guest) return;
    const room = pick(rooms.filter((r) => r.status === "ready"), i * 3 + 1);
    const nights = 3 + (i % 10);
    // A spread across the calendar: some finished, one in-house, some ahead.
    const startOffset = [-26, -19, -12, -8, -5, -2, 0, 1, 4, 7, 11, 16, 23, 31][i % 14]!;
    const checkIn = now + startOffset * DAY;
    const checkOut = checkIn + nights * DAY;
    const past = checkOut < now;
    const inHouse = checkIn <= now && checkOut >= now;
    const double = i % 3 === 0;
    const status: StayStatus = past ? "checked_out" : inHouse ? "checked_in" : "booked";
    const tentative = !past && !inHouse && i % 5 === 0;
    const rate = room.ratePerNightPaise + (double ? 250_000 : 0);
    const gross = rate * nights;
    const discountPct = i % 4 === 0 ? 10 : 0;
    const payable = Math.round(gross * (1 - discountPct / 100) * 1.18);
    const paid = past ? payable : inHouse ? Math.round(payable * 0.5) : i % 3 === 0 ? Math.round(payable * 0.25) : 0;
    const id = `stay_${i + 1}`;
    const person = (who: "guest" | "companion"): DemoStayPerson => ({
      who,
      guestId: who === "guest" ? guest.id : null,
      name: who === "guest" ? guest.fullName : `${guest.fullName.split(" ")[0]}'s companion`,
      gender: who === "guest" ? guest.gender : null,
      checkIn: iso(checkIn),
      checkOut: iso(checkOut),
      arrivedAt: past || inHouse ? iso(checkIn + 11 * 3600_000) : null,
      leftAt: past ? iso(checkOut + 10 * 3600_000) : null,
    });
    stays.push({
      id,
      reference: `TRE-${String(2601 + i)}`,
      guestId: guest.id,
      enquiryId: e.id,
      recordOnly: false,
      roomCode: room.code,
      roomCategory: room.category,
      occupancy: double ? "double" : "single",
      companionName: double ? person("companion").name : null,
      companionGuestId: null,
      companionGender: double ? (guest.gender === "male" ? "female" : "male") : null,
      checkIn: iso(checkIn),
      checkOut: iso(checkOut),
      status,
      tentative,
      pickupMode: i % 2 === 0 ? "tre" : "self",
      pickupAt: i % 2 === 0 ? iso(checkIn - 4 * 3600_000) : null,
      pickupLocation: i % 2 === 0 ? "Rajiv Gandhi International Airport" : null,
      dropMode: i % 3 === 0 ? "tre" : "self",
      dropAt: i % 3 === 0 ? iso(checkOut + 3 * 3600_000) : null,
      dropLocation: i % 3 === 0 ? "Hyderabad Deccan station" : null,
      ratePerNightPaise: rate,
      discountPct,
      extras:
        i % 3 === 0
          ? [{ label: "Airport transfer", amountPaise: 250_000, quantity: 1 }]
          : i % 5 === 0
            ? [{ label: "Extra therapy session", amountPaise: 180_000, quantity: 2 }]
            : [],
      note: i % 4 === 0 ? "Ground-floor room requested — knee trouble." : null,
      invoiceNumber: past ? `MW-${1000 + i}` : null,
      revision: past ? 3 : 1,
      notifiedRevision: past ? 3 : i % 3 === 0 ? 0 : 1,
      lastNotifiedAt: i % 3 === 0 ? null : iso(checkIn - 8 * DAY),
      guestArrivedAt: past || inHouse ? iso(checkIn + 11 * 3600_000) : null,
      guestLeftAt: past ? iso(checkOut + 10 * 3600_000) : null,
      companionArrivedAt: double && (past || inHouse) ? iso(checkIn + 11 * 3600_000) : null,
      companionLeftAt: double && past ? iso(checkOut + 10 * 3600_000) : null,
      payments: paid
        ? [
            {
              id: `pay_${id}_1`,
              amountPaise: paid,
              method: pick(["upi", "card", "bank_transfer"] as const, i),
              reference: `REF${90210 + i}`,
              paidAt: iso(checkIn - 2 * DAY),
              receivedByName: e.assignedToName ?? "Front Office",
            },
          ]
        : [],
      history: [
        { id: `h_${id}_1`, at: iso(checkIn - 9 * DAY), byName: e.assignedToName ?? "Front Office", what: "Booking created" },
        ...(status === "checked_in" || status === "checked_out"
          ? [{ id: `h_${id}_2`, at: iso(checkIn + 11 * 3600_000), byName: "Front Office", what: "Guest checked in" }]
          : []),
        ...(status === "checked_out"
          ? [{ id: `h_${id}_3`, at: iso(checkOut + 10 * 3600_000), byName: "Front Office", what: "Guest checked out" }]
          : []),
      ],
      createdAt: iso(checkIn - 9 * DAY),
      updatedAt: iso(Math.min(now, checkOut)),
    });
  });

  // ---- Visit history -------------------------------------------------------
  // Every finished stay mirrors into a visit row, plus older history imported
  // from the guest-list spreadsheet so the analytics have years to look at.
  const visits: DemoVisit[] = [];
  for (const s of stays.filter((x) => x.status === "checked_out")) {
    const g = db.guests.find((x) => x.id === s.guestId)!;
    visits.push({
      id: `visit_${s.id}`,
      guestId: g.id,
      guestName: g.fullName,
      phone: g.phone,
      email: g.email,
      nationality: "Indian",
      city: g.city,
      arrivalDate: ymd(Date.parse(s.checkIn)),
      departureDate: ymd(Date.parse(s.checkOut)),
      nights: Math.round((Date.parse(s.checkOut) - Date.parse(s.checkIn)) / DAY),
      dayVisit: false,
      didNotArrive: false,
      occupancy: s.occupancy,
      roomCode: s.roomCode,
      roomCategory: s.roomCategory,
      stayId: s.id,
      paymentType: "paid",
      age: null,
      gender: g.gender,
      editedByName: null,
      source: "booking",
      createdAt: s.checkOut,
    });
  }
  db.guests.forEach((g, i) => {
    if (i % 2 !== 0) return;
    const back = 60 + ((i * 37) % 900);
    const arrive = now - back * DAY;
    const nights = 1 + ((i * 5) % 14);
    const dayVisit = nights === 1 && i % 7 === 0;
    visits.push({
      id: `visit_imp_${i}`,
      guestId: g.id,
      guestName: g.fullName,
      phone: g.phone,
      email: g.email,
      nationality: pick(NATIONALITIES, i),
      city: g.city,
      arrivalDate: ymd(arrive),
      departureDate: dayVisit ? ymd(arrive) : ymd(arrive + nights * DAY),
      nights: dayVisit ? null : nights,
      dayVisit,
      didNotArrive: i % 23 === 0,
      occupancy: i % 3 === 0 ? "double" : "single",
      roomCode: pick(rooms, i).code,
      roomCategory: pick(rooms, i).category,
      stayId: null,
      paymentType: pick(PAYMENT_TYPES, i),
      age: 24 + ((i * 7) % 48),
      gender: g.gender,
      editedByName: null,
      source: "guest_list_import",
      createdAt: iso(arrive),
    });
  });

  // ---- Clinical forms ------------------------------------------------------
  const FORM_TYPES = ["admission", "daily_chart", "physio", "consent", "discharge"];
  const clinicalForms: DemoClinicalForm[] = [];
  stays
    .filter((s) => s.status === "checked_out" || s.status === "checked_in")
    .forEach((s, i) => {
      const g = db.guests.find((x) => x.id === s.guestId)!;
      const type = pick(FORM_TYPES, i);
      const signed = s.status === "checked_out" && i % 2 === 0;
      clinicalForms.push({
        id: `cform_${i + 1}`,
        guestId: g.id,
        guestName: g.fullName,
        stayId: s.id,
        type,
        status: signed ? "signed_off" : s.status === "checked_out" ? "submitted" : "draft",
        answers: {
          complaints: "Lower back stiffness, disturbed sleep.",
          bp: "128/82",
          pulse: 76,
          weightKg: 71 + (i % 12),
          notes: "Tolerating therapies well; continue the current plan.",
        },
        filledByName: "Dr. Kavitha Iyer",
        signedOffByName: signed ? "Dr. Kavitha Iyer" : null,
        signedOffAt: signed ? s.checkOut : null,
        createdAt: s.checkIn,
        updatedAt: signed ? s.checkOut : s.checkIn,
      });
    });

  // ---- Saved analytics dashboards -----------------------------------------
  const dashboards: DemoDashboard[] = [
    {
      id: "dash_pipeline",
      name: "Pipeline health",
      description: "Where leads come from and where they stop.",
      widgets: [
        { id: "w1", title: "Leads by source", dataset: "leads", metric: "leads", groupBy: "source", splitBy: null, chart: "bar", size: "medium", ageBands: [], limit: 10, includeNonLeads: false, excludeLost: false, includeNoShows: false, includeUpcoming: false, filters: { date: { preset: "last_90_days", from: null, to: null } } },
        { id: "w2", title: "Conversion by stage", dataset: "leads", metric: "leads", groupBy: "stage", splitBy: null, chart: "bar", size: "medium", ageBands: [], limit: 12, includeNonLeads: false, excludeLost: false, includeNoShows: false, includeUpcoming: false, filters: { date: { preset: "last_90_days", from: null, to: null } } },
        { id: "w3", title: "Leads by city", dataset: "leads", metric: "leads", groupBy: "city", splitBy: null, chart: "bar", size: "full", ageBands: [], limit: 8, includeNonLeads: false, excludeLost: false, includeNoShows: false, includeUpcoming: false, filters: { date: { preset: "last_12_months", from: null, to: null } } },
      ],
      createdByName: "Ananya Krishnan",
      updatedByName: null,
      updatedAt: iso(now - 9 * DAY),
    },
    {
      id: "dash_visits",
      name: "Who actually stays",
      description: "Visit history by nationality, occupancy and length of stay.",
      widgets: [
        { id: "v1", title: "Visits by nationality", dataset: "visits", metric: "visits", groupBy: "nationality", splitBy: null, chart: "bar", size: "medium", ageBands: [], limit: 8, includeNonLeads: false, excludeLost: false, includeNoShows: false, includeUpcoming: false, filters: { date: { preset: "last_12_months", from: null, to: null } } },
        { id: "v2", title: "Average stay by occupancy", dataset: "visits", metric: "avg_stay", groupBy: "occupancy", splitBy: null, chart: "bar", size: "medium", ageBands: [], limit: 6, includeNonLeads: false, excludeLost: false, includeNoShows: false, includeUpcoming: false, filters: { date: { preset: "last_12_months", from: null, to: null } } },
      ],
      createdByName: "Rohit Malhotra",
      updatedByName: "Ananya Krishnan",
      updatedAt: iso(now - 3 * DAY),
    },
  ];

  // ---- Resource links ------------------------------------------------------
  const resourceFolders = [
    { id: "rfold_1", name: "Brochures", parentId: null },
    { id: "rfold_2", name: "Policies", parentId: null },
    { id: "rfold_3", name: "Partner rates", parentId: null },
  ];
  const resourceLinks: DemoResourceLink[] = [
    { id: "rlink_1", folderId: "rfold_1", title: "Programme brochure (Drive)", url: "https://drive.example.com/meridian-brochure", note: "Latest, Nov 2026", createdByName: "Ananya Krishnan", createdAt: iso(now - 40 * DAY) },
    { id: "rlink_2", folderId: "rfold_1", title: "Room photos", url: "https://drive.example.com/meridian-rooms", note: null, createdByName: "Fatima Sheikh", createdAt: iso(now - 25 * DAY) },
    { id: "rlink_3", folderId: "rfold_2", title: "Cancellation policy", url: "https://drive.example.com/cancellation", note: "Send with every confirmation", createdByName: "Rohit Malhotra", createdAt: iso(now - 60 * DAY) },
    { id: "rlink_4", folderId: "rfold_3", title: "Corporate rate card", url: "https://drive.example.com/corporate-rates", note: null, createdByName: "Rohit Malhotra", createdAt: iso(now - 15 * DAY) },
  ];

  // ---- Attendance ----------------------------------------------------------
  const attendance: DemoAttendanceDay[] = [];
  db.users.slice(0, 6).forEach((u, ui) => {
    for (let d = 1; d <= 30; d++) {
      const day = ymd(now - d * DAY);
      const weekend = new Date(now - d * DAY).getUTCDay();
      const off = weekend === 0 || (ui + d) % 11 === 0;
      const inMin = 9 * 60 + ((ui * 7 + d) % 25);
      const outMin = 18 * 60 + ((ui * 5 + d) % 40);
      attendance.push({
        empCode: `EMP${String(101 + ui)}`,
        name: u.name,
        day,
        firstIn: off ? null : `${String(Math.floor(inMin / 60)).padStart(2, "0")}:${String(inMin % 60).padStart(2, "0")}`,
        lastOut: off ? null : `${String(Math.floor(outMin / 60)).padStart(2, "0")}:${String(outMin % 60).padStart(2, "0")}`,
        minutes: off ? 0 : outMin - inMin,
        status: off ? (weekend === 0 ? "leave" : "absent") : outMin - inMin < 300 ? "half_day" : "present",
      });
    }
  });

  return {
    rooms,
    stays,
    visits,
    clinicalForms,
    dashboards,
    resourceFolders,
    resourceLinks,
    attendance,
    billing: {
      gstRatePct: 18,
      legalName: "Meridian Wellness Retreat Pvt Ltd",
      gstin: "36AABCM1234F1Z5",
      address: "Shamirpet, Hyderabad, Telangana 500078",
      invoicePrefix: "MW",
      nextInvoiceNo: 1043,
    },
    roleAccess: {},
    stageVisibility: {},
    permissionMatrix: {},
  };
}
