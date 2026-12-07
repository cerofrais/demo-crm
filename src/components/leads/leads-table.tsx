"use client";

import { MessageCircle, RefreshCw, Link2 } from "lucide-react";
import { Badge } from "@/components/ui";
import { STAGE_MAP } from "@/lib/kanban";
import { cn, formatIST } from "@/lib/utils";
import { leadHighlight } from "@/lib/lead-highlight";
import { LeadCard } from "./lead-card";
import type { EnquiryDTO } from "@/lib/types";
import { leadSourceLabel } from "@/lib/lead-source";

export function LeadsTable({
  enquiries,
  onSelect,
}: {
  enquiries: EnquiryDTO[];
  onSelect: (e: EnquiryDTO) => void;
}) {
  return (
    <>
      {/* Phone: card list (reuses the board card) */}
      <div className="space-y-2 p-3 md:hidden">
        {enquiries.map((e) => (
          <LeadCard key={e.id} enquiry={e} onClick={() => onSelect(e)} />
        ))}
        {enquiries.length === 0 && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            No leads match your filters.
          </p>
        )}
      </div>

      {/* md+: full table */}
      <div className="m-4 hidden overflow-hidden rounded-xl border border-border bg-card md:block">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-secondary/60 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">City</th>
              <th className="px-4 py-3">Age</th>
              <th className="px-4 py-3">Source</th>
              <th className="px-4 py-3">Stage</th>
              <th className="px-4 py-3">Owner</th>
              <th className="px-4 py-3">Updated</th>
            </tr>
          </thead>
          <tbody>
            {enquiries.map((e) => {
              const s = STAGE_MAP[e.stage];
              // Same boundary as the board card — a colleague's remark the
              // owner has not read, rose once a task time on the lead is up.
              // The bar goes on the first CELL, not on the row: the row's
              // `last:border-0` is a :last-child rule and would beat any
              // border-width set here, leaving the bottom row unmarked.
              const highlight = leadHighlight(e);
              return (
                <tr
                  key={e.id}
                  onClick={() => onSelect(e)}
                  title={highlight?.title}
                  className={cn(
                    "cursor-pointer border-b border-border last:border-0 hover:bg-secondary/40",
                    highlight?.rowClassName,
                  )}
                >
                  <td className={cn("px-4 py-3", highlight?.rowBarClassName)}>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      {e.linkGroupId && (
                        <Link2 className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-label="Linked to another lead" />
                      )}
                      {e.guest.phone}
                      <MessageCircle className="h-3.5 w-3.5 text-green-600" />
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5">
                      {e.guest.fullName}
                      {e.isReturningFlag && (
                        <RefreshCw className="h-3 w-3 text-brand-600" />
                      )}
                      {/* Same signal as the board card — a WhatsApp message
                          we were never told arrived. `relative` is required
                          for the same reason as there: an unanchored .sr-only
                          escapes to <html> and stretches the document. */}
                      {e.unconfirmedMessages > 0 && (
                        <span
                          title={
                            e.unconfirmedMessages === 1
                              ? "1 WhatsApp message was never confirmed delivered — it may not have arrived"
                              : `${e.unconfirmedMessages} WhatsApp messages were never confirmed delivered — they may not have arrived`
                          }
                          className="relative inline-flex items-center gap-0.5 rounded bg-destructive/10 px-1 py-0.5 text-[10px] font-semibold leading-none text-destructive"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                          {e.unconfirmedMessages}
                          <span className="sr-only">unconfirmed WhatsApp messages</span>
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {e.guest.email ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {e.guest.city ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {e.guest.ageGroup ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <Badge className="bg-secondary text-secondary-foreground">
                      {leadSourceLabel(e)}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <Badge className={s?.badge ?? "bg-secondary"}>
                      {s?.label ?? e.stage}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {e.assignedToName ?? (
                      <span className="italic">Unassigned</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {formatIST(e.lastActivityAt, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                </tr>
              );
            })}
            {enquiries.length === 0 && (
              <tr>
                <td
                  colSpan={9}
                  className="px-4 py-12 text-center text-muted-foreground"
                >
                  No leads match your filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
    </>
  );
}
