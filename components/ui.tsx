import Link from "next/link";
import type { ReactNode } from "react";

export function Card({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-stone-200 bg-white ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-stone-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-stone-800">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageTitle({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-stone-900">{title}</h1>
        {sub && <p className="mt-0.5 text-sm text-stone-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="-mx-4 overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
            {head.map((h, i) => (
              <th key={i} className="px-4 py-2 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">{children}</tbody>
      </table>
      {empty && <p className="px-4 py-6 text-center text-sm text-stone-400">Nothing here yet.</p>}
    </div>
  );
}
export const Td = ({ children, className = "", colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) => (
  <td colSpan={colSpan} className={`px-4 py-2.5 align-top ${className}`}>{children}</td>
);

const tone: Record<string, string> = {
  draft: "bg-stone-100 text-stone-600",
  submitted: "bg-amber-100 text-amber-800",
  pending_approval: "bg-amber-100 text-amber-800",
  approved: "bg-sky-100 text-sky-800",
  issued: "bg-sky-100 text-sky-800",
  acknowledged: "bg-sky-100 text-sky-800",
  partially_shipped: "bg-indigo-100 text-indigo-800",
  shipped: "bg-indigo-100 text-indigo-800",
  in_transit: "bg-indigo-100 text-indigo-800",
  partially_received: "bg-violet-100 text-violet-800",
  received: "bg-emerald-100 text-emerald-800",
  verified: "bg-emerald-100 text-emerald-800",
  matched: "bg-emerald-100 text-emerald-800",
  paid: "bg-emerald-100 text-emerald-800",
  closed: "bg-stone-200 text-stone-700",
  rejected: "bg-rose-100 text-rose-800",
  active: "bg-emerald-100 text-emerald-800",
  on_hold: "bg-amber-100 text-amber-800",
  cancelled: "bg-rose-100 text-rose-800",
  disputed: "bg-rose-100 text-rose-800",
  outright: "bg-stone-100 text-stone-700",
  consignment: "bg-orange-100 text-orange-800",
};
export function Badge({ v }: { v: string | null | undefined }) {
  if (!v) return null;
  const cls = tone[v] ?? (v.includes("await") ? "bg-amber-100 text-amber-800" : v.includes("exceed") || v.includes("variance") ? "bg-rose-100 text-rose-800" : "bg-stone-100 text-stone-700");
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{v.replaceAll("_", " ")}</span>;
}

export function Button({ children, variant = "primary", name, value, className = "" }: { children: ReactNode; variant?: "primary" | "ghost" | "danger"; name?: string; value?: string; className?: string }) {
  const v = {
    primary: "bg-[var(--brand)] text-white hover:bg-[var(--brand-dark)]",
    ghost: "border border-stone-300 bg-white text-stone-700 hover:bg-stone-50",
    danger: "border border-rose-300 bg-white text-rose-700 hover:bg-rose-50",
  }[variant];
  return (
    <button type="submit" name={name} value={value} className={`inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-medium ${v} ${className}`}>
      {children}
    </button>
  );
}

export function LinkButton({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "ghost" }) {
  const v = variant === "primary" ? "bg-[var(--brand)] text-white hover:opacity-90" : "border border-stone-300 bg-white text-stone-700 hover:bg-stone-50";
  return <Link href={href} className={`inline-flex items-center rounded-lg px-3.5 py-2 text-sm font-medium ${v}`}>{children}</Link>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-stone-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
    </label>
  );
}
export const inputCls = "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/20";

export function Stat({ label, value, href }: { label: string; value: ReactNode; href?: string }) {
  const body = (
    <div className="rounded-xl border border-stone-200 bg-white p-4 hover:border-stone-300">
      <div className="text-xs uppercase tracking-wide text-stone-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-stone-900">{value}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">{children}</p>;
}
