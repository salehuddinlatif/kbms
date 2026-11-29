import type { ReactNode } from "react";
import { brand } from "@/lib/format";
import { PrintButton } from "./print-button";

/** A-branded printable document. Supplier details never appear on documents shown to retailers. */
export function DocPage({ title, number, meta, to, children, footer }: { title: string; number: string; meta: [string, ReactNode][]; to?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-sm print:p-0">
      <div className="no-print mb-6 flex justify-end"><PrintButton /></div>
      <div className="flex items-start justify-between border-b-2 border-[var(--brand)] pb-4">
        <div>
          {brand.logo ? <img src={brand.logo} alt={brand.name} className="h-12 w-auto" /> : <div className="text-xl font-bold text-[var(--brand)]">{brand.name}</div>}
          {brand.tagline && <div className="text-stone-500">{brand.tagline}</div>}
          <div className="mt-1 text-xs text-stone-500">{process.env.NEXT_PUBLIC_BRAND_ADDRESS ?? ""}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold uppercase tracking-wide">{title}</div>
          <div className="font-mono">{number}</div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-6">
        <div>{to}</div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-right">
          {meta.map(([k, v]) => (
            <div key={k} className="contents"><dt className="text-stone-500">{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>
      </div>
      <div className="mt-6">{children}</div>
      {footer && <div className="mt-8 border-t border-stone-200 pt-3 text-xs text-stone-500">{footer}</div>}
    </div>
  );
}

export function DocTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="w-full border-collapse">
      <thead><tr className="border-b border-stone-300 text-left">{head.map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-stone-100">{r.map((c, j) => <td key={j} className="py-2 pr-3 align-top">{c}</td>)}</tr>)}</tbody>
    </table>
  );
}
