"use client";

/**
 * Demo routes for the features merged from main in December 2026: the room
 * book and stays with their billing, visit history, clinical forms, guest
 * UHIDs, analytics dashboards, resource links, attendance, lead linking and
 * the extended Permissions page.
 *
 * Registered by api-router.ts alongside ext-routes.ts and ext-oct.ts, so
 * these share its route table, envelope and most-specific-first matching.
 */
import { getDb, mutateDb, newId, nowIso } from "./store";
import { DEMO_USERS } from "./seed";
import { ensureExt, type DemoExt } from "./ext-seed";
import { buildDec, type DemoDec, type DemoStay, type DemoVisit } from "./dec-seed";
import type { DemoData, DemoEnquiry } from "./types";
import type { ExtRouteApi } from "./ext-routes";

const DAY = 86_400_000;
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function ensureDec(e: DemoExt, db: DemoData): DemoDec {
  if (!e.dec) e.dec = buildDec(db);
  return e.dec;
}

export function registerDecRoutes({ on, ok, currentUser }: ExtRouteApi) {
  const ext = () => ensureExt(getDb(), DEMO_USERS);
  const dec = () => ensureDec(ext(), getDb());
  const mutateDec = (fn: (d: DemoDec, db: DemoData) => void) =>
    mutateDb((db) => fn(ensureDec(ensureExt(db, DEMO_USERS), db), db));
  const live = (db: DemoData) => db.enquiries.filter((e) => !e.deletedAt);

  // =========================================================================
  // Dashboard
  // =========================================================================

  /** The last 7 and last 30 days side by side, which is what the page shows. */
  on("GET", "/api/dashboard/stats", () => {
    const db = getDb();
    const leads = live(db);
    const period = (days: number) => {
      const from = new Date(Date.now() - days * DAY).toISOString();
      const inRange = leads.filter((e) => e.createdAt >= from);
      const byStage = new Map<string, number>();
      const bySource = new Map<string, number>();
      let revenue = 0;
      for (const e of inRange) {
        byStage.set(e.stage, (byStage.get(e.stage) ?? 0) + 1);
        bySource.set(e.source, (bySource.get(e.source) ?? 0) + 1);
        if ((e.stage === "booking_confirmed" || e.stage === "converted") && e.quotedPriceINR) {
          revenue += e.quotedPriceINR;
        }
      }
      const won = (byStage.get("booking_confirmed") ?? 0) + (byStage.get("converted") ?? 0);
      return {
        total: inRange.length,
        won,
        lost: byStage.get("lost") ?? 0,
        byStage: [...byStage].map(([stage, count]) => ({ stage, count })),
        bySource: [...bySource].sort((a, b) => b[1] - a[1]).map(([source, count]) => ({ source, count })),
        revenueByCurrency: [{ currency: "INR", total: revenue }],
      };
    };
    return ok({ week: period(7), month: period(30) });
  });

  // =========================================================================
  // Calls — the per-rep chart
  // =========================================================================

  on("GET", "/api/calls/stats", ({ query }) => {
    const db = getDb();
    const from = query.get("from");
    const to = query.get("to");
    const rows = db.calls.filter((c) => {
      const day = c.startedAt.slice(0, 10);
      return (!from || day >= from) && (!to || day <= to);
    });
    // Buckets by IST day across the span the rows actually cover.
    const days = [...new Set(rows.map((c) => c.startedAt.slice(0, 10)))].sort();
    const perRep = new Map<string, { label: string; total: number }>();
    for (const c of rows) {
      const key = c.repKeycloakId ?? "";
      const cur = perRep.get(key) ?? { label: c.repName ?? "Nobody took it", total: 0 };
      cur.total += 1;
      perRep.set(key, cur);
    }
    const reps = [...perRep]
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 7)
      .map(([key, v]) => ({ key, label: v.label, total: v.total }));
    const repKeys = new Set(reps.map((r) => r.key));
    const buckets = days.map((day) => {
      const inDay = rows.filter((c) => c.startedAt.slice(0, 10) === day);
      const counts: Record<string, number> = {};
      for (const r of reps) counts[r.key] = 0;
      let other = 0;
      for (const c of inDay) {
        const key = c.repKeycloakId ?? "";
        if (repKeys.has(key)) counts[key] = (counts[key] ?? 0) + 1;
        else other += 1;
      }
      return { key: day, label: day.slice(5), total: inDay.length, counts, other };
    });
    return ok({
      total: rows.length,
      totalDurationSec: rows.reduce((s, c) => s + c.durationSec, 0),
      withRecording: rows.filter((c) => c.recordingUrl).length,
      requested: query.get("granularity") ?? "auto",
      granularity: "day",
      reps,
      buckets,
    });
  });

  // =========================================================================
  // Rooms and stays
  // =========================================================================

  const guestOf = (db: DemoData, id: string) => db.guests.find((g) => g.id === id);
  const nightsOf = (s: DemoStay) => Math.max(1, Math.round((Date.parse(s.checkOut) - Date.parse(s.checkIn)) / DAY));

  /** Invoice arithmetic, in paise: room, extras, discount, then GST. */
  function totals(s: DemoStay, gstRatePct: number) {
    const nights = nightsOf(s);
    const room = s.ratePerNightPaise * nights;
    const extras = s.extras.reduce((sum, x) => sum + x.amountPaise * x.quantity, 0);
    const subtotal = room + extras;
    const discount = Math.round(subtotal * (s.discountPct / 100));
    const taxable = subtotal - discount;
    const gst = Math.round(taxable * (gstRatePct / 100));
    const total = taxable + gst;
    const paid = s.payments.reduce((sum, p) => sum + p.amountPaise, 0);
    return { nights, roomPaise: room, extrasPaise: extras, subtotalPaise: subtotal, discountPaise: discount, taxablePaise: taxable, gstRatePct, gstPaise: gst, totalPaise: total, paidPaise: paid, duePaise: total - paid };
  }

  /** Exactly the StayDTO lib/stays.ts returns, so the room pages render as
   *  they do in production. */
  function stayDTO(db: DemoData, d: DemoDec, s: DemoStay) {
    const g = guestOf(db, s.guestId);
    const t = totals(s, d.billing.gstRatePct);
    const paymentState: "pending" | "partial" | "paid" | "complimentary" =
      t.totalPaise === 0 ? "complimentary" : t.paidPaise === 0 ? "pending" : t.paidPaise >= t.totalPaise ? "paid" : "partial";
    const people = [
      { who: "guest" as const, guestId: s.guestId, name: g?.fullName ?? "Guest", gender: g?.gender ?? null, checkIn: s.checkIn, checkOut: s.checkOut, nights: t.nights, arrivedAt: s.guestArrivedAt, leftAt: s.guestLeftAt },
      ...(s.occupancy === "double"
        ? [{ who: "companion" as const, guestId: s.companionGuestId, name: s.companionName ?? "Second guest", gender: s.companionGender, checkIn: s.checkIn, checkOut: s.checkOut, nights: t.nights, arrivedAt: s.companionArrivedAt, leftAt: s.companionLeftAt }]
        : []),
    ];
    return {
      id: s.id,
      guestId: s.guestId,
      guestName: g?.fullName ?? "Guest",
      guestPhone: g?.phone ?? null,
      guestEmail: g?.email ?? null,
      enquiryId: s.enquiryId,
      recordOnly: s.recordOnly,
      roomCode: s.roomCode,
      roomCategory: s.roomCategory,
      occupancy: s.occupancy,
      companionName: s.companionName,
      companionGuestId: s.companionGuestId,
      checkIn: s.checkIn,
      checkOut: s.checkOut,
      nights: t.nights,
      people,
      reference: s.reference,
      tentative: s.tentative,
      pickupMode: s.pickupMode,
      pickupAt: s.pickupAt,
      pickupLocation: s.pickupLocation,
      dropMode: s.dropMode,
      dropAt: s.dropAt,
      dropLocation: s.dropLocation,
      ratePerNightPaise: s.ratePerNightPaise,
      discountPct: s.discountPct,
      extras: s.extras,
      note: s.note,
      status: s.status,
      invoiceNumber: s.invoiceNumber,
      totalPaise: t.totalPaise,
      paidPaise: t.paidPaise,
      balancePaise: t.duePaise,
      paymentState,
      payments: s.payments.map((p) => ({ id: p.id, amountPaise: p.amountPaise, paidAt: p.paidAt, method: p.method, reference: p.reference })),
      revision: s.revision,
      notifiedRevision: s.notifiedRevision,
      // The client has not been told about the newest version of the booking.
      unsent: s.notifiedRevision < s.revision,
      lastNotifiedAt: s.lastNotifiedAt,
      createdAt: s.createdAt,
      // Only an admin may remove a booking that has money against it.
      deleteBlocker: s.payments.length ? "This booking has payments recorded against it." : null,
    };
  }

  on("GET", "/api/rooms", () => {
    const db = getDb();
    const d = dec();
    const now = Date.now();
    return ok(
      d.rooms.map((r) => {
        const onRoom = d.stays.filter((s) => s.roomCode === r.code && s.status !== "cancelled");
        const current = onRoom.find((s) => Date.parse(s.checkIn) <= now && Date.parse(s.checkOut) >= now) ?? null;
        // The next one due, so a ready room still shows who is coming.
        const next = onRoom
          .filter((s) => Date.parse(s.checkIn) > now)
          .sort((a, b) => (a.checkIn < b.checkIn ? -1 : 1))[0] ?? null;
        return {
          code: r.code,
          category: r.category,
          wing: r.wing,
          status: r.status,
          note: r.note,
          hkNote: r.hkNote,
          current: current ? stayDTO(db, d, current) : null,
          next: next ? stayDTO(db, d, next) : null,
        };
      }),
    );
  });

  on("PATCH", "/api/rooms/:code", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    mutateDec((d) => {
      const r = d.rooms.find((x) => x.code === params.code);
      if (!r) return;
      if (["ready", "blocked", "maintenance", "notready"].includes(String(b.status))) {
        r.status = b.status as typeof r.status;
      }
      if ("note" in b) r.note = typeof b.note === "string" && b.note ? b.note : null;
      if ("hkNote" in b) r.hkNote = typeof b.hkNote === "string" && b.hkNote ? b.hkNote : null;
      if (typeof b.ratePerNightPaise === "number") r.ratePerNightPaise = b.ratePerNightPaise;
    });
    return ok(dec().rooms.find((x) => x.code === params.code) ?? null);
  });

  on("GET", "/api/stays", ({ query }) => {
    const db = getDb();
    const d = dec();
    const status = query.get("status");
    const q = query.get("q")?.toLowerCase();
    let list = d.stays.slice();
    if (status && status !== "all") {
      // "open" is what the page opens on: anything not finished or called off.
      list = status === "open"
        ? list.filter((s) => s.status !== "checked_out" && s.status !== "cancelled")
        : list.filter((s) => s.status === status);
    }
    if (q) {
      list = list.filter((s) => {
        const g = guestOf(db, s.guestId);
        return (
          g?.fullName.toLowerCase().includes(q) ||
          s.roomCode.toLowerCase().includes(q) ||
          s.reference.toLowerCase().includes(q)
        );
      });
    }
    list.sort((a, b) => (a.checkIn < b.checkIn ? -1 : 1));
    // A bare array: stays-table.tsx reads the rows directly, and the
    // movement sheet iterates what it is given.
    return ok(list.map((s) => stayDTO(db, d, s)));
  });

  on("GET", "/api/stays/eligible", ({ query }) => {
    // Leads that could be given a room: far enough along, no stay yet.
    const db = getDb();
    const d = dec();
    const q = (query.get("q") ?? "").toLowerCase();
    const taken = new Set(d.stays.map((s) => s.enquiryId).filter(Boolean));
    const rows = live(db)
      .filter((e) => !taken.has(e.id))
      .filter((e) => ["qualified", "pricing_shared", "doctor_consultation", "payment_received", "booking_confirmed"].includes(e.stage))
      .map((e) => ({ enquiryId: e.id, guestId: e.guestId, name: guestOf(db, e.guestId)?.fullName ?? "Guest", phone: guestOf(db, e.guestId)?.phone ?? null, stage: e.stage }))
      .filter((r) => !q || r.name.toLowerCase().includes(q) || (r.phone ?? "").includes(q))
      .slice(0, 20);
    return ok(rows);
  });

  on("GET", "/api/stays/guests", ({ query }) => {
    const db = getDb();
    const q = (query.get("q") ?? "").toLowerCase();
    const rows = db.guests
      .filter((g) => !q || g.fullName.toLowerCase().includes(q) || (g.phone ?? "").includes(q))
      .slice(0, 20)
      .map((g) => ({ id: g.id, name: g.fullName, fullName: g.fullName, phone: g.phone, email: g.email, gender: g.gender }));
    return ok(rows);
  });

  on("GET", "/api/stays/:id", ({ params }) => {
    const db = getDb();
    const d = dec();
    const s = d.stays.find((x) => x.id === params.id);
    if (!s) throw new Error("Booking not found");
    return ok(stayDTO(db, d, s));
  });

  on("GET", "/api/stays/:id/history", ({ params }) => {
    const s = dec().stays.find((x) => x.id === params.id);
    return ok(s?.history ?? []);
  });

  on("POST", "/api/stays", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const db = getDb();
    const d = dec();
    const guestId = String(b.guestId ?? "");
    const guest = guestOf(db, guestId);
    if (!guest) throw new Error("Pick a guest for the booking.");
    const roomCode = String(b.roomCode ?? "");
    const room = d.rooms.find((r) => r.code === roomCode);
    if (!room) throw new Error("Pick a room.");
    const checkIn = String(b.checkIn ?? nowIso());
    const checkOut = String(b.checkOut ?? new Date(Date.parse(checkIn) + 3 * DAY).toISOString());
    if (Date.parse(checkOut) <= Date.parse(checkIn)) throw new Error("Check-out has to be after check-in.");
    // A room cannot hold two bookings at once; the real route refuses this too.
    const clash = d.stays.find(
      (s) => s.roomCode === roomCode && s.status !== "cancelled" && Date.parse(s.checkIn) < Date.parse(checkOut) && Date.parse(checkIn) < Date.parse(s.checkOut),
    );
    if (clash) throw new Error(`${roomCode} is already booked for those dates (${clash.reference}).`);
    const me = currentUser();
    const stay: DemoStay = {
      id: newId("stay"),
      reference: `TRE-${2700 + d.stays.length}`,
      guestId,
      enquiryId: typeof b.enquiryId === "string" ? b.enquiryId : null,
      recordOnly: Boolean(b.recordOnly),
      roomCode,
      roomCategory: room.category,
      occupancy: b.occupancy === "double" ? "double" : "single",
      companionName: typeof b.companionName === "string" && b.companionName ? b.companionName : null,
      companionGuestId: typeof b.companionGuestId === "string" ? b.companionGuestId : null,
      companionGender: typeof b.companionGender === "string" ? b.companionGender : null,
      checkIn,
      checkOut,
      status: "booked",
      tentative: Boolean(b.tentative),
      pickupMode: b.pickupMode === "tre" ? "tre" : "self",
      pickupAt: typeof b.pickupAt === "string" ? b.pickupAt : null,
      pickupLocation: typeof b.pickupLocation === "string" ? b.pickupLocation : null,
      dropMode: b.dropMode === "tre" ? "tre" : "self",
      dropAt: typeof b.dropAt === "string" ? b.dropAt : null,
      dropLocation: typeof b.dropLocation === "string" ? b.dropLocation : null,
      ratePerNightPaise: typeof b.ratePerNightPaise === "number" ? b.ratePerNightPaise : room.ratePerNightPaise,
      discountPct: typeof b.discountPct === "number" ? b.discountPct : 0,
      extras: Array.isArray(b.extras) ? (b.extras as DemoStay["extras"]) : [],
      note: typeof b.note === "string" ? b.note : null,
      invoiceNumber: null,
      revision: 1,
      notifiedRevision: 0,
      lastNotifiedAt: null,
      guestArrivedAt: null,
      guestLeftAt: null,
      companionArrivedAt: null,
      companionLeftAt: null,
      payments: [],
      history: [{ id: newId("h"), at: nowIso(), byName: me.name, what: "Booking created" }],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    mutateDec((dd) => {
      dd.stays.push(stay);
    });
    return ok(stayDTO(getDb(), dec(), stay));
  });

  on("PATCH", "/api/stays/:id", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const me = currentUser();
    mutateDec((d) => {
      const s = d.stays.find((x) => x.id === params.id);
      if (!s) return;
      const set = <K extends keyof DemoStay>(k: K, v: DemoStay[K] | undefined) => {
        if (v !== undefined) s[k] = v;
      };
      if (typeof b.roomCode === "string") {
        const room = d.rooms.find((r) => r.code === b.roomCode);
        if (room) {
          s.roomCode = room.code;
          s.roomCategory = room.category;
        }
      }
      set("checkIn", typeof b.checkIn === "string" ? b.checkIn : undefined);
      set("checkOut", typeof b.checkOut === "string" ? b.checkOut : undefined);
      set("discountPct", typeof b.discountPct === "number" ? b.discountPct : undefined);
      set("ratePerNightPaise", typeof b.ratePerNightPaise === "number" ? b.ratePerNightPaise : undefined);
      set("note", typeof b.note === "string" ? b.note : undefined);
      s.revision += 1;
      set("extras", Array.isArray(b.extras) ? (b.extras as DemoStay["extras"]) : undefined);
      if (b.occupancy === "single" || b.occupancy === "double") s.occupancy = b.occupancy;
      if (typeof b.companionName === "string") s.companionName = b.companionName || null;
      s.updatedAt = nowIso();
      s.history.push({ id: newId("h"), at: nowIso(), byName: me.name, what: "Booking updated" });
    });
    const d = dec();
    const s = d.stays.find((x) => x.id === params.id);
    return ok(s ? stayDTO(getDb(), d, s) : null);
  });

  on("DELETE", "/api/stays/:id", ({ params }) => {
    const me = currentUser();
    mutateDec((d) => {
      const s = d.stays.find((x) => x.id === params.id);
      if (!s) return;
      // Cancelled, not erased — the room frees up but the booking stays on
      // the record, which is what the history tab is for.
      s.status = "cancelled";
      s.updatedAt = nowIso();
      s.history.push({ id: newId("h"), at: nowIso(), byName: me.name, what: "Booking cancelled" });
    });
    return ok({ id: params.id, status: "cancelled" });
  });

  /** check_in / check_out / confirm / cancel, and the per-person arrivals. */
  on("POST", "/api/stays/:id/action", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const action = String(b.action ?? "");
    const who = b.who === "companion" ? "companion" : "guest";
    const me = currentUser();
    mutateDec((d) => {
      const s = d.stays.find((x) => x.id === params.id);
      if (!s) return;
      const at = typeof b.at === "string" ? b.at : nowIso();
      switch (action) {
        case "confirm":
          s.status = "booked";
          s.tentative = false;
          break;
        case "check_in":
          s.status = "checked_in";
          if (who === "guest") s.guestArrivedAt = at;
          else s.companionArrivedAt = at;
          break;
        case "check_out":
          if (who === "guest") s.guestLeftAt = at;
          else s.companionLeftAt = at;
          // Only finished once everyone on the booking has gone.
          if (s.guestLeftAt && (s.occupancy === "single" || s.companionLeftAt)) s.status = "checked_out";
          break;
        case "cancel":
          s.status = "cancelled";
          break;
        default:
          return;
      }
      s.updatedAt = nowIso();
      s.history.push({ id: newId("h"), at: nowIso(), byName: me.name, what: `${action.replace(/_/g, " ")} (${who})` });
    });
    const d = dec();
    const s = d.stays.find((x) => x.id === params.id);
    return ok(s ? stayDTO(getDb(), d, s) : null);
  });

  on("POST", "/api/stays/:id/payments", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const amount = Number(b.amountPaise ?? 0);
    if (!amount || amount <= 0) throw new Error("Enter an amount.");
    const me = currentUser();
    const payment = {
      id: newId("pay"),
      amountPaise: Math.round(amount),
      method: (["cash", "card", "upi", "bank_transfer"].includes(String(b.method ?? b.mode)) ? String(b.method ?? b.mode) : "cash") as "cash" | "card" | "upi" | "bank_transfer",
      reference: typeof b.reference === "string" && b.reference ? b.reference : null,
      paidAt: typeof b.paidAt === "string" ? b.paidAt : nowIso(),
      receivedByName: me.name,
    };
    mutateDec((d) => {
      const s = d.stays.find((x) => x.id === params.id);
      if (!s) return;
      s.payments.push(payment);
      s.updatedAt = nowIso();
      s.history.push({ id: newId("h"), at: nowIso(), byName: me.name, what: `Payment recorded (₹${(payment.amountPaise / 100).toLocaleString("en-IN")})` });
    });
    const d = dec();
    const s = d.stays.find((x) => x.id === params.id);
    return ok(s ? stayDTO(getDb(), d, s) : null);
  });

  on("DELETE", "/api/stays/:id/payments/:paymentId", ({ params }) => {
    const me = currentUser();
    mutateDec((d) => {
      const s = d.stays.find((x) => x.id === params.id);
      if (!s) return;
      s.payments = s.payments.filter((p) => p.id !== params.paymentId);
      s.history.push({ id: newId("h"), at: nowIso(), byName: me.name, what: "Payment removed" });
    });
    const d = dec();
    const s = d.stays.find((x) => x.id === params.id);
    return ok(s ? stayDTO(getDb(), d, s) : null);
  });

  on("POST", "/api/stays/:id/send", ({ params, body }) => {
    const kind = String((body as Record<string, unknown>)?.kind ?? "confirmation");
    const db = getDb();
    const me = currentUser();
    const d = dec();
    const s = d.stays.find((x) => x.id === params.id);
    const to = s ? guestOf(db, s.guestId)?.email ?? null : null;
    mutateDec((dd) => {
      const row = dd.stays.find((x) => x.id === params.id);
      if (row) {
        row.history.push({ id: newId("h"), at: nowIso(), byName: me.name, what: `${kind} email sent to ${to ?? "the guest"}` });
        row.notifiedRevision = row.revision;
        row.lastNotifiedAt = nowIso();
      }
    });
    return ok({ sent: true, to, kind });
  });

  // =========================================================================
  // Visit history
  // =========================================================================

  /** The stored row as the page's VisitDTO. */
  function visitDTO(d: DemoDec, v: DemoVisit) {
    const stay = v.stayId ? d.stays.find((s) => s.id === v.stayId) : null;
    const issues: string[] = [];
    if (!v.nationality) issues.push("No nationality on the row");
    if (v.age == null && !v.dayVisit) issues.push("No age listed");
    if (v.didNotArrive) issues.push("Marked as did not arrive");
    return {
      ...v,
      booking: stay ? { status: stay.status, recordOnly: stay.recordOnly } : null,
      paymentType: (["paid", "complimentary", "gift_voucher"].includes(v.paymentType ?? "") ? v.paymentType : "unknown") as "paid" | "complimentary" | "gift_voucher" | "unknown",
      shownAge: v.age,
      ageFromBirth: false,
      ageFromForm: v.age != null,
      issues,
      details: null,
      // Where the row sits on the imported spreadsheet, for checking a flag.
      sheetRows: v.source === "guest_list_import" ? `Row ${100 + (parseInt(v.id.replace(/\D/g, ""), 10) % 800)}` : "",
    };
  }

  on("GET", "/api/visits", ({ query }) => {
    const d = dec();
    const q = query.get("q")?.toLowerCase();
    const from = query.get("from");
    const to = query.get("to");
    let list = d.visits.slice();
    if (q) list = list.filter((v) => v.guestName.toLowerCase().includes(q) || (v.phone ?? "").includes(q));
    if (from) list = list.filter((v) => (v.arrivalDate ?? "") >= from);
    if (to) list = list.filter((v) => (v.arrivalDate ?? "") <= to);
    list.sort((a, b) => ((a.arrivalDate ?? "") < (b.arrivalDate ?? "") ? 1 : -1));
    const page = Number(query.get("page") ?? 1) || 1;
    const pageSize = Number(query.get("pageSize") ?? 50) || 50;
    const me = currentUser();
    const admin = me.role === "ADMIN" || me.role === "MANAGER";
    return ok({
      items: list.slice((page - 1) * pageSize, page * pageSize).map((v) => visitDTO(d, v)),
      total: list.length,
      // Nights across the whole filtered set, not just the page on screen.
      nights: list.reduce((sum, v) => sum + (v.nights ?? 0), 0),
      page,
      pageSize,
      canDownload: admin,
      canEdit: admin,
      canManageRooms: admin,
      rooms: d.rooms.map((r) => ({ code: r.code, category: r.category })),
    });
  });

  on("PATCH", "/api/visits/:id", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const me = currentUser();
    mutateDec((d) => {
      const v = d.visits.find((x) => x.id === params.id);
      if (!v) return;
      for (const k of ["nationality", "occupancy", "roomCode", "paymentType", "gender", "city"] as const) {
        if (typeof b[k] === "string") (v as unknown as Record<string, unknown>)[k] = b[k];
      }
      if (typeof b.age === "number") v.age = b.age;
      if (typeof b.didNotArrive === "boolean") v.didNotArrive = b.didNotArrive;
      if (typeof b.arrivalDate === "string") v.arrivalDate = b.arrivalDate;
      if (typeof b.departureDate === "string") v.departureDate = b.departureDate;
      if (v.arrivalDate && v.departureDate) {
        v.nights = Math.max(0, Math.round((Date.parse(v.departureDate) - Date.parse(v.arrivalDate)) / DAY)) || null;
      }
      v.editedByName = me.name;
    });
    const d = dec();
    const v = d.visits.find((x) => x.id === params.id);
    return ok(v ? visitDTO(d, v) : null);
  });

  on("GET", "/api/guests/:id/visits", ({ params }) => {
    const d = dec();
    return ok(
      d.visits
        .filter((v) => v.guestId === params.id)
        .sort((a, b) => ((a.arrivalDate ?? "") < (b.arrivalDate ?? "") ? 1 : -1))
        .map((v) => visitDTO(d, v)),
    );
  });

  on("GET", "/api/guests/:id/stays", ({ params }) => {
    const db = getDb();
    const d = dec();
    return ok(d.stays.filter((s) => s.guestId === params.id).map((s) => stayDTO(db, d, s)));
  });

  // =========================================================================
  // UHID
  // =========================================================================

  const formatUhid = (n: number) => `MW${String(n).padStart(5, "0")}`;

  on("POST", "/api/guests/:id/uhid", ({ params }) => {
    let issued = "";
    mutateDb((db) => {
      const g = db.guests.find((x) => x.id === params.id);
      if (!g) return;
      if (g.uhid) {
        issued = g.uhid;
        return;
      }
      // Next in sequence across every guest that already holds one.
      const highest = db.guests.reduce((max, x) => {
        const n = Number((x.uhid ?? "").replace(/\D/g, ""));
        return Number.isFinite(n) && n > max ? n : max;
      }, 10_000);
      issued = formatUhid(highest + 1);
      g.uhid = issued;
      g.updatedAt = nowIso();
    });
    return ok({ id: params.id, uhid: issued });
  });

  /** An administrator correcting a UHID that was issued wrongly. */
  on("PATCH", "/api/guests/:id/uhid", ({ params, body }) => {
    const next = String((body as Record<string, unknown>)?.uhid ?? "").trim().toUpperCase();
    if (!/^MW\d{5}$/.test(next)) throw new Error("A UHID looks like MW01234.");
    const db = getDb();
    const clash = db.guests.find((g) => g.uhid === next && g.id !== params.id);
    if (clash) throw new Error(`${next} already belongs to ${clash.fullName}.`);
    mutateDb((d) => {
      const g = d.guests.find((x) => x.id === params.id);
      if (g) {
        g.uhid = next;
        g.updatedAt = nowIso();
      }
    });
    return ok({ id: params.id, uhid: next });
  });

  // =========================================================================
  // Clinical forms
  // =========================================================================

  on("GET", "/api/clinical-forms/guests", ({ query }) => {
    const db = getDb();
    const d = dec();
    const q = (query.get("q") ?? "").toLowerCase();
    // Guests who are in-house or have been — the people a form is about.
    const ids = new Set(d.stays.filter((s) => s.status === "checked_in" || s.status === "checked_out").map((s) => s.guestId));
    const rows = db.guests
      .filter((g) => ids.has(g.id))
      .filter((g) => !q || g.fullName.toLowerCase().includes(q))
      .map((g) => ({
        id: g.id,
        name: g.fullName,
        uhid: g.uhid ?? null,
        phone: g.phone,
        forms: d.clinicalForms.filter((f) => f.guestId === g.id).length,
        inHouse: d.stays.some((s) => s.guestId === g.id && s.status === "checked_in"),
      }));
    return ok(rows);
  });

  on("GET", "/api/guests/:id/clinical-forms", ({ params }) =>
    ok(dec().clinicalForms.filter((f) => f.guestId === params.id)),
  );

  on("POST", "/api/guests/:id/clinical-forms", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const db = getDb();
    const g = db.guests.find((x) => x.id === params.id);
    if (!g) throw new Error("Guest not found");
    const me = currentUser();
    const d = dec();
    const form = {
      id: newId("cform"),
      guestId: g.id,
      guestName: g.fullName,
      stayId: d.stays.find((s) => s.guestId === g.id && s.status === "checked_in")?.id ?? null,
      type: String(b.type ?? "admission"),
      status: "draft" as const,
      answers: (b.answers as Record<string, unknown>) ?? {},
      filledByName: me.name,
      signedOffByName: null,
      signedOffAt: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    mutateDec((dd) => {
      dd.clinicalForms.push(form);
    });
    return ok(form);
  });

  on("GET", "/api/clinical-forms/:id", ({ params }) => {
    const f = dec().clinicalForms.find((x) => x.id === params.id);
    if (!f) throw new Error("Form not found");
    return ok(f);
  });

  on("PATCH", "/api/clinical-forms/:id", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    mutateDec((d) => {
      const f = d.clinicalForms.find((x) => x.id === params.id);
      if (!f) return;
      // A signed-off form is the record of what was decided; it does not
      // quietly change afterwards.
      if (f.status === "signed_off") return;
      if (b.answers && typeof b.answers === "object") f.answers = { ...f.answers, ...(b.answers as Record<string, unknown>) };
      f.updatedAt = nowIso();
    });
    const f = dec().clinicalForms.find((x) => x.id === params.id);
    if (f?.status === "signed_off") throw new Error("That form is signed off and can no longer be edited.");
    return ok(f ?? null);
  });

  on("POST", "/api/clinical-forms/:id/status", ({ params, body }) => {
    const next = String((body as Record<string, unknown>)?.status ?? "");
    const me = currentUser();
    if (next === "signed_off" && me.role !== "DOCTOR" && me.role !== "DOCTORADMIN" && me.role !== "ADMIN") {
      throw new Error("Only a doctor can sign a form off.");
    }
    mutateDec((d) => {
      const f = d.clinicalForms.find((x) => x.id === params.id);
      if (!f) return;
      if (next === "submitted" || next === "draft" || next === "signed_off") f.status = next;
      if (next === "signed_off") {
        f.signedOffByName = me.name;
        f.signedOffAt = nowIso();
      }
      f.updatedAt = nowIso();
    });
    return ok(dec().clinicalForms.find((x) => x.id === params.id) ?? null);
  });

  on("DELETE", "/api/clinical-forms/:id", ({ params }) => {
    mutateDec((d) => {
      d.clinicalForms = d.clinicalForms.filter((f) => f.id !== params.id || f.status === "signed_off");
    });
    return ok({ id: params.id, deleted: true });
  });

  // =========================================================================
  // Lead linking, consultation done, lead-from-message
  // =========================================================================

  on("GET", "/api/enquiries/link-candidates", ({ query }) => {
    const db = getDb();
    const q = (query.get("q") ?? "").toLowerCase();
    const exclude = query.get("exclude");
    return ok(
      live(db)
        .filter((e) => e.id !== exclude)
        .map((e) => ({ id: e.id, name: guestOf(db, e.guestId)?.fullName ?? "Guest", phone: guestOf(db, e.guestId)?.phone ?? null, stage: e.stage, createdAt: e.createdAt }))
        .filter((r) => !q || r.name.toLowerCase().includes(q) || (r.phone ?? "").includes(q))
        .slice(0, 20),
    );
  });

  on("GET", "/api/enquiries/:id/links", ({ params }) => {
    const db = getDb();
    const e = db.enquiries.find((x) => x.id === params.id);
    const ids = (e?.linkedEnquiryIds ?? []) as string[];
    return ok(
      ids
        .map((id) => db.enquiries.find((x) => x.id === id))
        .filter((x): x is DemoEnquiry => Boolean(x))
        .map((x) => ({ id: x.id, name: guestOf(db, x.guestId)?.fullName ?? "Guest", stage: x.stage, createdAt: x.createdAt })),
    );
  });

  on("POST", "/api/enquiries/:id/links", ({ params, body }) => {
    const other = String((body as Record<string, unknown>)?.enquiryId ?? "");
    if (!other || other === params.id) throw new Error("Pick a different lead to link.");
    mutateDb((db) => {
      // Linked both ways, so either card shows the other.
      for (const [a, b] of [[params.id!, other], [other, params.id!]]) {
        const e = db.enquiries.find((x) => x.id === a);
        if (!e) continue;
        const ids = new Set(e.linkedEnquiryIds ?? []);
        ids.add(b);
        e.linkedEnquiryIds = [...ids];
      }
    });
    return ok({ id: params.id, linked: other });
  });

  on("DELETE", "/api/enquiries/:id/links", ({ params, query, body }) => {
    const other = query.get("enquiryId") ?? String((body as Record<string, unknown>)?.enquiryId ?? "");
    mutateDb((db) => {
      for (const [a, b] of [[params.id!, other], [other, params.id!]]) {
        const e = db.enquiries.find((x) => x.id === a);
        if (e?.linkedEnquiryIds) e.linkedEnquiryIds = e.linkedEnquiryIds.filter((x) => x !== b);
      }
    });
    return ok({ id: params.id, unlinked: other });
  });

  /** The doctor marking the phone consultation done, which accepts the lead. */
  on("POST", "/api/enquiries/:id/consultation-done", ({ params, body }) => {
    const note = typeof (body as Record<string, unknown>)?.note === "string" ? String((body as Record<string, unknown>).note) : null;
    const me = currentUser();
    mutateDb((db) => {
      const e = db.enquiries.find((x) => x.id === params.id);
      if (!e) return;
      e.doctorDecision = "accepted";
      e.doctorDecisionAt = nowIso();
      e.doctorDecisionNote = note ?? "Phone consultation done — cleared for the programme.";
      e.lastActivityAt = nowIso();
      db.activities.push({
        id: newId("act"),
        enquiryId: e.id,
        guestId: e.guestId,
        actorSub: me.sub,
        actorRole: me.role,
        actorName: me.name,
        actionType: "consultation_done",
        metadata: {},
        createdAt: nowIso(),
      });
    });
    const db = getDb();
    const e = db.enquiries.find((x) => x.id === params.id);
    return ok(e ? { id: e.id, doctorDecision: e.doctorDecision, doctorDecisionAt: e.doctorDecisionAt } : null);
  });

  /** Turn an inbound message, or an emailed form, into a lead. */
  const leadFromSource = (guestId: string, source: string) => {
    const me = currentUser();
    let created = "";
    mutateDb((db) => {
      const g = db.guests.find((x) => x.id === guestId);
      if (!g) return;
      created = newId("enq");
      db.enquiries.push({
        id: created,
        guestId,
        stage: "new_lead",
        source,
        assignedToSub: me.sub,
        assignedToName: me.name,
        packageId: null,
        referralCodeId: null,
        isReturningFlag: true,
        quotedPriceINR: null,
        proposedDates: null,
        lostReason: null,
        campaignLabel: null,
        intakeNotes: null,
        tags: [],
        boardPosition: 0,
        needsAttention: true,
        aiScore: null,
        aiScoreReason: null,
        aiAssist: null,
        aiAssistAt: null,
        rnrProgress: null,
        doctorDecision: null,
        doctorDecisionAt: null,
        doctorDecisionNote: null,
        lostRequestPending: false,
        preferredCheckIn: null,
        deletedAt: null,
        lastActivityAt: nowIso(),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
    });
    return created;
  };

  on("POST", "/api/messages/:id/create-lead", ({ params }) => {
    const db = getDb();
    const m = db.messages.find((x) => x.id === params.id);
    if (!m?.guestId) throw new Error("That message is not against a guest.");
    const id = leadFromSource(m.guestId, m.channel === "email" ? "email" : "whatsapp");
    return ok({ enquiryId: id });
  });

  on("POST", "/api/guests/:id/lead-from-email", ({ params }) => ok({ enquiryId: leadFromSource(params.id!, "email") }));

  on("POST", "/api/deleted-leads/:id", ({ params }) => {
    // Restore, the counterpart of the archive's PATCH.
    mutateDb((db) => {
      const e = db.enquiries.find((x) => x.id === params.id);
      if (e) {
        e.deletedAt = null;
        e.updatedAt = nowIso();
      }
    });
    return ok({ id: params.id, restored: true });
  });

  // =========================================================================
  // Resource links
  // =========================================================================

  on("GET", "/api/resource-links/folders", () => ok(dec().resourceFolders));
  on("GET", "/api/resource-links", ({ query }) => {
    const folderId = query.get("folderId");
    const list = dec().resourceLinks.filter((l) => !folderId || l.folderId === folderId);
    return ok(list);
  });

  on("POST", "/api/resource-links/folders", ({ body }) => {
    const name = String((body as Record<string, unknown>)?.name ?? "").trim();
    if (!name) throw new Error("Give the folder a name.");
    const folder = { id: newId("rfold"), name, parentId: (body as Record<string, unknown>).parentId as string | null ?? null };
    mutateDec((d) => {
      d.resourceFolders.push(folder);
    });
    return ok(folder);
  });

  on("PATCH", "/api/resource-links/folders/:id", ({ params, body }) => {
    const name = String((body as Record<string, unknown>)?.name ?? "").trim();
    mutateDec((d) => {
      const f = d.resourceFolders.find((x) => x.id === params.id);
      if (f && name) f.name = name;
    });
    return ok(dec().resourceFolders.find((x) => x.id === params.id) ?? null);
  });

  on("DELETE", "/api/resource-links/folders/:id", ({ params }) => {
    mutateDec((d) => {
      d.resourceFolders = d.resourceFolders.filter((f) => f.id !== params.id);
      // The links outlive their folder rather than vanishing with it.
      for (const l of d.resourceLinks) if (l.folderId === params.id) l.folderId = null;
    });
    return ok({ id: params.id, deleted: true });
  });

  on("POST", "/api/resource-links", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const title = String(b.title ?? "").trim();
    const url = String(b.url ?? "").trim();
    if (!title || !url) throw new Error("A link needs a title and a URL.");
    const me = currentUser();
    const link = {
      id: newId("rlink"),
      folderId: typeof b.folderId === "string" && b.folderId ? b.folderId : null,
      title,
      url,
      note: typeof b.note === "string" && b.note ? b.note : null,
      createdByName: me.name,
      createdAt: nowIso(),
    };
    mutateDec((d) => {
      d.resourceLinks.push(link);
    });
    return ok(link);
  });

  on("PATCH", "/api/resource-links/:id", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    mutateDec((d) => {
      const l = d.resourceLinks.find((x) => x.id === params.id);
      if (!l) return;
      if (typeof b.title === "string" && b.title.trim()) l.title = b.title.trim();
      if (typeof b.url === "string" && b.url.trim()) l.url = b.url.trim();
      if ("note" in b) l.note = typeof b.note === "string" && b.note ? b.note : null;
      if ("folderId" in b) l.folderId = typeof b.folderId === "string" && b.folderId ? b.folderId : null;
    });
    return ok(dec().resourceLinks.find((x) => x.id === params.id) ?? null);
  });

  // =========================================================================
  // Permissions page: matrix, role access, stage visibility
  // =========================================================================

  on("PUT", "/api/permissions/matrix", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const role = String(b.role ?? "");
    const perms = Array.isArray(b.permissions) ? (b.permissions as string[]) : [];
    if (role === "ADMIN") throw new Error("The administrator role cannot be narrowed.");
    mutateDec((d) => {
      d.permissionMatrix[role] = perms;
    });
    return ok({ role, permissions: perms });
  });

  on("DELETE", "/api/permissions/matrix", ({ query, body }) => {
    const role = query.get("role") ?? String((body as Record<string, unknown>)?.role ?? "");
    mutateDec((d) => {
      delete d.permissionMatrix[role];
    });
    return ok({ role, reset: true });
  });

  on("GET", "/api/permissions/role-access", () => ok({ rules: dec().roleAccess }));
  on("PUT", "/api/permissions/role-access", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const key = String(b.key ?? b.prefix ?? "");
    const roles = Array.isArray(b.roles) ? (b.roles as string[]) : [];
    mutateDec((d) => {
      d.roleAccess[key] = roles;
    });
    return ok({ key, roles });
  });
  on("DELETE", "/api/permissions/role-access", ({ query, body }) => {
    const key = query.get("key") ?? String((body as Record<string, unknown>)?.key ?? "");
    mutateDec((d) => {
      delete d.roleAccess[key];
    });
    return ok({ key, reset: true });
  });

  on("GET", "/api/permissions/stage-visibility", () => ok({ rules: dec().stageVisibility }));
  on("PUT", "/api/permissions/stage-visibility", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const stage = String(b.stage ?? "");
    const roles = Array.isArray(b.roles) ? (b.roles as string[]) : [];
    mutateDec((d) => {
      d.stageVisibility[stage] = roles;
    });
    return ok({ stage, roles });
  });
  on("DELETE", "/api/permissions/stage-visibility", ({ query, body }) => {
    const stage = query.get("stage") ?? String((body as Record<string, unknown>)?.stage ?? "");
    mutateDec((d) => {
      delete d.stageVisibility[stage];
    });
    return ok({ stage, reset: true });
  });

  // =========================================================================
  // Attendance and billing settings
  // =========================================================================

  on("POST", "/api/attendance/sync", () => {
    const d = dec();
    // The real sync pulls the biometric device; here it reports the rows it
    // already holds, so the page's "last run" reads truthfully.
    return ok({
      ok: true,
      error: null,
      daysUpserted: new Set(d.attendance.map((a) => a.day)).size,
      connection: { ok: true, detail: "This demo holds its own attendance; there is no TeamOffice device to reach." },
    });
  });

  on("GET", "/api/billing-settings", () => ok(dec().billing));
  on("PUT", "/api/billing-settings", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    mutateDec((d) => {
      if (typeof b.gstRatePct === "number") d.billing.gstRatePct = b.gstRatePct;
      for (const k of ["legalName", "gstin", "address", "invoicePrefix"] as const) {
        if (typeof b[k] === "string") d.billing[k] = b[k] as string;
      }
    });
    return ok(dec().billing);
  });

  // =========================================================================
  // Analytics
  // =========================================================================
  registerAnalytics({ on, ok, currentUser }, { dec, mutateDec, live });
}

// ===========================================================================
// Analytics
//
// main answers a widget with generated SQL over Postgres. There is no
// database here, so the same question is answered over the demo store: the
// two datasets (leads and visit history), the metrics, the dimensions and
// the date range all behave as they do in production, and the result carries
// the same coverage lines and notes the page prints under the chart.
// ===========================================================================

type Cell = { value: number | null; records: number; people: number; won: number; stays: number };
type Bucket = { key: string; label: string; kind: "value" | "unknown" | "other" };
type Row = { key: string; label: string; people: string; won: boolean; nights: number | null; split: string; splitLabel: string; day: string };

const UNKNOWN: Bucket = { key: "__unknown__", label: "Not recorded", kind: "unknown" };

function registerAnalytics(
  { on, ok, currentUser }: ExtRouteApi,
  h: { dec: () => DemoDec; mutateDec: (fn: (d: DemoDec, db: DemoData) => void) => void; live: (db: DemoData) => DemoEnquiry[] },
) {
  const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  /** The preset's first and last day, in IST terms. */
  function range(filters: Record<string, unknown> | undefined): { from: string | null; to: string | null; label: string } {
    const date = (filters?.date ?? {}) as Record<string, unknown>;
    const preset = String(date.preset ?? "all");
    const now = new Date();
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const back = (n: number) => day(new Date(Date.now() - n * DAY));
    switch (preset) {
      case "today": return { from: day(now), to: day(now), label: "Today" };
      case "last_7_days": return { from: back(7), to: day(now), label: "Last 7 days" };
      case "last_30_days": return { from: back(30), to: day(now), label: "Last 30 days" };
      case "last_90_days": return { from: back(90), to: day(now), label: "Last 90 days" };
      case "last_12_months": return { from: back(365), to: day(now), label: "Last 12 months" };
      case "this_month": return { from: `${day(now).slice(0, 7)}-01`, to: day(now), label: "This month" };
      case "this_year": return { from: `${now.getFullYear()}-01-01`, to: day(now), label: "This year" };
      case "custom": return { from: (date.from as string) ?? null, to: (date.to as string) ?? null, label: "Custom range" };
      default: return { from: null, to: null, label: "All time" };
    }
  }

  const ageBandOf = (age: number | null, breaks: number[]): string => {
    if (age == null) return UNKNOWN.key;
    const sorted = (breaks.length ? breaks : [25, 35, 45, 55, 65]).slice().sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) if (age < sorted[i]!) return i === 0 ? `<${sorted[0]}` : `${sorted[i - 1]}-${sorted[i]! - 1}`;
    return `${sorted[sorted.length - 1]}+`;
  };

  /** One flat row per record, with every dimension already resolved — the
   *  grouping below then works the same way whichever dataset was asked for. */
  function rowsFor(widget: Record<string, unknown>, db: DemoData, d: DemoDec): { rows: Row[]; unit: string; coverageFields: string[] } {
    const dataset = String(widget.dataset ?? "leads");
    const r = range(widget.filters as Record<string, unknown>);
    const groupBy = (widget.groupBy as string) ?? null;
    const splitBy = (widget.splitBy as string) ?? null;
    const bands = (widget.ageBands as number[]) ?? [];
    const inRange = (day: string | null) => !!day && (!r.from || day >= r.from) && (!r.to || day <= r.to);

    if (dataset === "visits") {
      const src = d.visits
        .filter((v) => widget.includeNoShows || !v.didNotArrive)
        .filter((v) => inRange(v.arrivalDate) || (!r.from && !r.to));
      const dim = (v: DemoVisit, which: string | null): Bucket => {
        switch (which) {
          case "nationality": return v.nationality ? { key: v.nationality, label: v.nationality, kind: "value" } : UNKNOWN;
          case "occupancy": return v.occupancy ? { key: v.occupancy, label: titleCase(v.occupancy), kind: "value" } : UNKNOWN;
          case "city": return v.city ? { key: v.city, label: v.city, kind: "value" } : UNKNOWN;
          case "gender": return v.gender ? { key: v.gender, label: titleCase(v.gender), kind: "value" } : UNKNOWN;
          case "age_group": { const b = ageBandOf(v.age, bands); return b === UNKNOWN.key ? UNKNOWN : { key: b, label: b, kind: "value" }; }
          case "room_category": return v.roomCategory ? { key: v.roomCategory, label: titleCase(v.roomCategory), kind: "value" } : UNKNOWN;
          case "payment_type": return v.paymentType ? { key: v.paymentType, label: titleCase(v.paymentType), kind: "value" } : UNKNOWN;
          case "month": return v.arrivalDate ? { key: v.arrivalDate.slice(0, 7), label: v.arrivalDate.slice(0, 7), kind: "value" } : UNKNOWN;
          case "week": return v.arrivalDate ? { key: v.arrivalDate, label: v.arrivalDate, kind: "value" } : UNKNOWN;
          default: return { key: "all", label: "All", kind: "value" };
        }
      };
      return {
        rows: src.map((v) => {
          const g = dim(v, groupBy);
          const s = dim(v, splitBy);
          return { key: g.key, label: g.label, people: v.guestId ?? v.id, won: false, nights: v.nights, split: s.key, splitLabel: s.label, day: v.arrivalDate ?? "" };
        }),
        unit: "visits",
        coverageFields: ["nationality", "age", "occupancy"],
      };
    }

    const src = h
      .live(db)
      .filter((e) => widget.includeNonLeads || e.stage !== "staff")
      .filter((e) => !widget.excludeLost || e.stage !== "lost")
      .filter((e) => inRange(e.createdAt.slice(0, 10)) || (!r.from && !r.to));
    const guestOf = (e: DemoEnquiry) => db.guests.find((g) => g.id === e.guestId);
    const dim = (e: DemoEnquiry, which: string | null): Bucket => {
      const g = guestOf(e);
      switch (which) {
        case "source": return { key: e.source, label: titleCase(e.source), kind: "value" };
        case "stage": return { key: e.stage, label: titleCase(e.stage), kind: "value" };
        case "city": return g?.city ? { key: g.city, label: g.city, kind: "value" } : UNKNOWN;
        case "gender": return g?.gender ? { key: g.gender, label: titleCase(g.gender), kind: "value" } : UNKNOWN;
        case "age_group": return g?.ageGroup ? { key: g.ageGroup, label: g.ageGroup, kind: "value" } : UNKNOWN;
        case "campaign": return e.campaignLabel ? { key: e.campaignLabel, label: e.campaignLabel, kind: "value" } : UNKNOWN;
        case "staff": return e.assignedToName ? { key: e.assignedToSub ?? e.assignedToName, label: e.assignedToName, kind: "value" } : UNKNOWN;
        case "tag": return e.tags[0] ? { key: e.tags[0], label: e.tags[0], kind: "value" } : UNKNOWN;
        case "month": return { key: e.createdAt.slice(0, 7), label: e.createdAt.slice(0, 7), kind: "value" };
        case "week": return { key: e.createdAt.slice(0, 10), label: e.createdAt.slice(0, 10), kind: "value" };
        default: return { key: "all", label: "All", kind: "value" };
      }
    };
    return {
      rows: src.map((e) => {
        const g = dim(e, groupBy);
        const s = dim(e, splitBy);
        return {
          key: g.key,
          label: g.label,
          people: e.guestId,
          won: e.stage === "booking_confirmed" || e.stage === "converted",
          nights: null,
          split: s.key,
          splitLabel: s.label,
          day: e.createdAt.slice(0, 10),
        };
      }),
      unit: "leads",
      coverageFields: ["city", "campaign", "age group"],
    };
  }

  const cellOf = (rows: Row[], metric: string): Cell => {
    const records = rows.length;
    const people = new Set(rows.map((r) => r.people)).size;
    const won = rows.filter((r) => r.won).length;
    const withNights = rows.filter((r) => r.nights != null);
    const stays = withNights.length;
    let value: number | null;
    switch (metric) {
      case "guests": case "visitors": value = people; break;
      case "won": value = won; break;
      case "conversion_rate": value = records ? Math.round((won / records) * 1000) / 10 : null; break;
      case "guest_nights": value = withNights.reduce((s, r) => s + (r.nights ?? 0), 0); break;
      case "avg_stay": value = stays ? Math.round((withNights.reduce((s, r) => s + (r.nights ?? 0), 0) / stays) * 10) / 10 : null; break;
      case "repeat_visitors": {
        const counts = new Map<string, number>();
        for (const r of rows) counts.set(r.people, (counts.get(r.people) ?? 0) + 1);
        value = [...counts.values()].filter((n) => n > 1).length;
        break;
      }
      default: value = records;
    }
    return { value, records, people, won, stays };
  };

  function runWidget(widget: Record<string, unknown>, full: boolean) {
    const db = getDb();
    const d = h.dec();
    const metric = String(widget.metric ?? "leads");
    const groupBy = (widget.groupBy as string) ?? null;
    const splitBy = (widget.splitBy as string) ?? null;
    const limit = full ? 1000 : Number(widget.limit ?? 10);
    const { rows, unit, coverageFields } = rowsFor(widget, db, d);
    const r = range(widget.filters as Record<string, unknown>);

    const byKey = new Map<string, Row[]>();
    for (const row of rows) (byKey.get(row.key) ?? byKey.set(row.key, []).get(row.key)!).push(row);
    const ordered = [...byKey.entries()].sort((a, b) => (cellOf(b[1], metric).value ?? 0) - (cellOf(a[1], metric).value ?? 0));
    const named = ordered.slice(0, limit);
    const rest = ordered.slice(limit);

    const seriesKeys = splitBy ? [...new Set(rows.map((x) => x.split))].slice(0, 8) : [];
    const series = seriesKeys.map((k) => ({
      key: k,
      label: rows.find((x) => x.split === k)?.splitLabel ?? k,
      kind: (k === UNKNOWN.key ? "unknown" : "value") as Bucket["kind"],
      total: cellOf(rows.filter((x) => x.split === k), metric),
    }));

    const groups = named.map(([key, rs]) => ({
      key,
      label: rs[0]!.label,
      kind: (key === UNKNOWN.key ? "unknown" : "value") as Bucket["kind"],
      total: cellOf(rs, metric),
      values: seriesKeys.map((sk) => cellOf(rs.filter((x) => x.split === sk), metric)),
    }));
    if (rest.length) {
      const restRows = rest.flatMap(([, rs]) => rs);
      groups.push({
        key: "__other__",
        label: `Other (${rest.length})`,
        kind: "other",
        total: cellOf(restRows, metric),
        values: seriesKeys.map((sk) => cellOf(restRows.filter((x) => x.split === sk), metric)),
      });
    }

    const known = rows.filter((x) => x.key !== UNKNOWN.key).length;
    const coverage = groupBy
      ? [{
          field: groupBy.replace(/_/g, " "),
          known,
          total: rows.length,
          text: rows.length
            ? `${known} of ${rows.length} have a ${groupBy.replace(/_/g, " ")} recorded.`
            : "Nothing in range.",
        }]
      : coverageFields.slice(0, 1).map((f) => ({ field: f, known: rows.length, total: rows.length, text: `${rows.length} rows in range.` }));

    const excluded: string[] = [];
    if (String(widget.dataset) === "visits") {
      if (!widget.includeNoShows) excluded.push("people who did not arrive");
      if (!widget.includeUpcoming) excluded.push("stays that have not happened yet");
    }
    const notes: string[] = [];
    if (String(widget.dataset ?? "leads") === "leads" && !widget.includeNonLeads) notes.push("Staff and other non-leads are left out.");
    if (String(widget.dataset ?? "leads") === "leads" && widget.excludeLost) notes.push("Lost / Dead is left out.");
    if (String(widget.dataset) === "visits" && !widget.includeNoShows) notes.push("People who did not arrive are left out.");

    return {
      metric,
      format: metric === "conversion_rate" ? "percent" : metric === "avg_stay" ? "nights" : "count",
      unit,
      groupBy,
      splitBy,
      groups,
      series,
      total: cellOf(rows, metric),
      overlapping: false,
      coverage,
      notes,
      rangeLabel: r.label,
      filterSummary: [],
      excluded,
      // Read beside the chart: a period still running, or a rate resting on
      // too few records to mean much.
      caveats: [
        ...(String(widget.dataset ?? "leads") === "leads" && metric === "conversion_rate" && rows.length < 20
          ? ["Only a handful of leads in range — the rate moves a lot on one more booking."]
          : []),
        ...(r.to === new Date().toISOString().slice(0, 10) ? ["The last period is still running."] : []),
      ],
    };
  }

  on("POST", "/api/analytics/query", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const widget = (b.widget ?? {}) as Record<string, unknown>;
    if (!widget.metric) throw new Error("The widget has no metric.");
    return ok(runWidget(widget, Boolean(b.full)));
  });

  on("GET", "/api/analytics/options", () => {
    const db = getDb();
    const d = h.dec();
    const uniq = (xs: (string | null | undefined)[]) =>
      [...new Set(xs.filter((x): x is string => Boolean(x)))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));
    const leads = h.live(db);
    return ok({
      cities: uniq(db.guests.map((g) => g.city)),
      campaigns: uniq(leads.map((e) => e.campaignLabel)),
      tags: uniq(leads.flatMap((e) => e.tags)),
      staff: uniq(leads.map((e) => e.assignedToName)),
      visitCities: uniq(d.visits.map((v) => v.city)),
      nationalities: uniq(d.visits.map((v) => v.nationality)),
      occupancies: uniq(d.visits.map((v) => v.occupancy)),
    });
  });

  on("GET", "/api/analytics/dashboards", () => ok(h.dec().dashboards.map((x) => ({ ...x, unreadable: 0 }))));

  on("POST", "/api/analytics/dashboards", ({ body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const name = String(b.name ?? "").trim();
    if (!name) throw new Error("Give the dashboard a name.");
    const me = currentUser();
    const dash = {
      id: newId("dash"),
      name,
      description: typeof b.description === "string" && b.description ? b.description : null,
      widgets: Array.isArray(b.widgets) ? (b.widgets as Record<string, unknown>[]) : [],
      createdByName: me.name,
      updatedByName: null,
      updatedAt: nowIso(),
    };
    h.mutateDec((d) => {
      d.dashboards.push(dash);
    });
    return ok({ ...dash, unreadable: 0 });
  });

  on("PATCH", "/api/analytics/dashboards/:id", ({ params, body }) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const me = currentUser();
    h.mutateDec((d) => {
      const dash = d.dashboards.find((x) => x.id === params.id);
      if (!dash) return;
      if (typeof b.name === "string" && b.name.trim()) dash.name = b.name.trim();
      if ("description" in b) dash.description = typeof b.description === "string" && b.description ? b.description : null;
      if (Array.isArray(b.widgets)) dash.widgets = b.widgets as Record<string, unknown>[];
      dash.updatedByName = me.name;
      dash.updatedAt = nowIso();
    });
    const dash = h.dec().dashboards.find((x) => x.id === params.id);
    return ok(dash ? { ...dash, unreadable: 0 } : null);
  });

  on("DELETE", "/api/analytics/dashboards/:id", ({ params }) => {
    h.mutateDec((d) => {
      d.dashboards = d.dashboards.filter((x) => x.id !== params.id);
    });
    return ok({ id: params.id, deleted: true });
  });
}

// ===========================================================================
// Downloads — reached by <a href> rather than fetch(), so the interceptor's
// click handler builds them here instead of letting the click fall through
// to a backend that is not there.
// ===========================================================================

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n");
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;

/** The movement sheet, a stay invoice, and a clinical form, as files. */
export function demoDecDownload(href: string): { filename: string; text: string } | null {
  const u = new URL(href, "http://demo.local");
  const path = u.pathname.replace(/\/$/, "");
  const db = getDb();
  const d = ensureDec(ensureExt(db, DEMO_USERS), db);
  const guestName = (id: string) => db.guests.find((g) => g.id === id)?.fullName ?? "Guest";

  if (path === "/api/stays/movement") {
    // Who arrives, who leaves and who stays put — the sheet the front desk
    // works from each morning.
    const kind = u.searchParams.get("kind") ?? "today";
    const day = u.searchParams.get("day") ?? new Date().toISOString().slice(0, 10);
    const rows: unknown[][] = [["Section", "Room", "Guest", "Check-in", "Check-out", "Occupancy", "Transport"]];
    const section = (s: (typeof d.stays)[number]) => {
      if (s.checkIn.slice(0, 10) === day) return "Arriving";
      if (s.checkOut.slice(0, 10) === day) return "Leaving";
      return "In house";
    };
    for (const s of d.stays.filter((x) => x.status !== "cancelled")) {
      if (s.checkIn.slice(0, 10) > day || s.checkOut.slice(0, 10) < day) continue;
      rows.push([
        section(s),
        s.roomCode,
        guestName(s.guestId),
        s.checkIn.slice(0, 16).replace("T", " "),
        s.checkOut.slice(0, 16).replace("T", " "),
        s.occupancy,
        s.pickupMode === "tre" ? `Pickup: ${s.pickupLocation ?? "arranged"}` : "Self",
      ]);
    }
    return { filename: `movement-${kind}-${day}.csv`, text: toCsv(rows) };
  }

  const inv = path.match(/^\/api\/stays\/([^/]+)\/invoice$/);
  if (inv) {
    const s = d.stays.find((x) => x.id === inv[1]);
    if (!s) return null;
    const nights = Math.max(1, Math.round((Date.parse(s.checkOut) - Date.parse(s.checkIn)) / DAY));
    const room = s.ratePerNightPaise * nights;
    const extras = s.extras.reduce((sum, x) => sum + x.amountPaise * x.quantity, 0);
    const discount = Math.round((room + extras) * (s.discountPct / 100));
    const taxable = room + extras - discount;
    const gst = Math.round(taxable * (d.billing.gstRatePct / 100));
    const paid = s.payments.reduce((sum, p) => sum + p.amountPaise, 0);
    const rows: unknown[][] = [
      [d.billing.legalName],
      [d.billing.address],
      [`GSTIN ${d.billing.gstin}`],
      [],
      ["Invoice", `${d.billing.invoicePrefix}-${d.billing.nextInvoiceNo}`],
      ["Booking", s.reference],
      ["Guest", guestName(s.guestId)],
      ["Room", `${s.roomCode} (${s.roomCategory}, ${s.occupancy})`],
      ["Stay", `${s.checkIn.slice(0, 10)} to ${s.checkOut.slice(0, 10)} — ${nights} night${nights === 1 ? "" : "s"}`],
      [],
      ["Description", "Qty", "Amount"],
      [`Room at ${rupees(s.ratePerNightPaise)}/night`, nights, rupees(room)],
      ...s.extras.map((x) => [x.label, x.quantity, rupees(x.amountPaise * x.quantity)]),
      ...(discount ? [[`Discount ${s.discountPct}%`, "", `-${rupees(discount)}`]] : []),
      ["Taxable value", "", rupees(taxable)],
      [`GST ${d.billing.gstRatePct}%`, "", rupees(gst)],
      ["Total", "", rupees(taxable + gst)],
      ["Paid", "", rupees(paid)],
      ["Due", "", rupees(taxable + gst - paid)],
    ];
    return { filename: `invoice-${s.reference}.csv`, text: toCsv(rows) };
  }

  const form = path.match(/^\/api\/clinical-forms\/([^/]+)\/pdf$/);
  if (form) {
    const f = d.clinicalForms.find((x) => x.id === form[1]);
    if (!f) return null;
    const lines = [
      `${d.billing.legalName} — ${f.type.replace(/_/g, " ")} form`,
      `Guest: ${f.guestName}`,
      `Filled by: ${f.filledByName} on ${f.createdAt.slice(0, 10)}`,
      f.signedOffByName ? `Signed off by: ${f.signedOffByName} on ${(f.signedOffAt ?? "").slice(0, 10)}` : "Not signed off",
      "",
      ...Object.entries(f.answers).map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v)}`),
      "",
      "The retreat prints this on its own paper form; the browser demo has no",
      "PDF renderer, so the filled answers are given as text.",
    ];
    return { filename: `${f.type}-${f.guestName.replace(/\s+/g, "-").toLowerCase()}.txt`, text: lines.join("\n") };
  }

  const blank = path.match(/^\/api\/clinical-forms\/blank\/([^/]+)\/pdf$/);
  if (blank) {
    return {
      filename: `${blank[1]}-blank.txt`,
      text: `${d.billing.legalName} — blank ${blank[1]!.replace(/_/g, " ")} form.\n\nThe retreat prints these on its own paper stock; the browser demo has no PDF renderer.`,
    };
  }
  return null;
}
