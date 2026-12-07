"use client";

import { Card } from "@/components/ui";
import { MATRIX_COLUMNS, matrixRowIds, matrixRowName, matrixValue, type MatrixRow } from "@/lib/source-matrix";

export function SourceStageMatrix({ rows }: { rows: MatrixRow[] }) {
  return (
    <div>
      <h2 className="text-sm font-semibold text-foreground">Source × stage matrix</h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Lost / Dead includes deleted leads. Staff and Non-Leads follow the total and are not counted in it. Each website
        form has its own row; Website (other) is website leads with no form on record. Pre-arrival: leads opened by the
        screening form. Complimentary DC Form: leads opened by the doctor consultation form.
      </p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-brand-700 text-left text-xs font-semibold uppercase tracking-wide text-white">
              <th className="sticky left-0 z-10 bg-brand-700 px-4 py-3">Source</th>
              {MATRIX_COLUMNS.map((c) => (
                <th key={c.id} className="px-3 py-3 text-center">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrixRowIds(rows).map((src) => (
              <tr key={src} className="border-b border-border last:border-0">
                <td className="sticky left-0 z-10 bg-card px-4 py-2.5 font-medium">
                  {matrixRowName(src)}
                </td>
                {MATRIX_COLUMNS.map((c) => {
                  const v = matrixValue(rows, src, c.id);
                  return (
                    <td
                      key={c.id}
                      className={`px-3 py-2.5 text-center ${
                        c.id === "total" ? "font-semibold" : v ? "font-medium text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {v}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="bg-secondary/60 font-semibold">
              <td className="sticky left-0 z-10 bg-secondary px-4 py-3">Total</td>
              {MATRIX_COLUMNS.map((c) => (
                <td key={c.id} className="px-3 py-3 text-center">
                  {matrixValue(rows, null, c.id)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </Card>
    </div>
  );
}
