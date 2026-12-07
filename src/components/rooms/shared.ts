import type { StayDTO } from "@/lib/stays";
import { istDate, istTime } from "@/lib/stay-billing";

export type { StayDTO };

export interface RoomDTO {
  code: string;
  category: "premium" | "executive";
  wing: string;
  status: "ready" | "blocked" | "maintenance" | "notready";
  note: string | null;
  hkNote: string | null;
  current: StayDTO | null;
  next: StayDTO | null;
}

export const ROOM_STATUS_LABELS: Record<RoomDTO["status"], string> = {
  ready: "Ready",
  blocked: "Management block",
  maintenance: "Under maintenance",
  notready: "Not ready",
};

export const STAY_STATUS_LABELS: Record<StayDTO["status"], string> = {
  booked: "Booked",
  checked_in: "Checked in",
  checked_out: "Checked out",
  cancelled: "Cancelled",
};

/** Tentative bookings wear one colour wherever they appear. */
export const TENTATIVE_BADGE = "bg-pink-100 text-pink-800";

export const PAYMENT_METHODS = ["UPI", "Bank transfer", "Card", "Cash", "Cheque", "Other"];

export const fmtDateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })
    : "—";

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "—";

export const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Rupees typed into a box → paise. Empty or junk is 0. */
export const toPaise = (v: string) => {
  const n = parseFloat(v.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export const fromPaise = (p: number) => (p ? String(p / 100) : "");

export const dateOf = (iso: string | null) => (iso ? istDate(new Date(iso)) : "");
export const timeOf = (iso: string | null) => (iso ? istTime(new Date(iso)) : "");

export const todayIst = () => istDate(new Date());
