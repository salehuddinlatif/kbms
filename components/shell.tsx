import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Flash } from "./flash";
import { brand } from "@/lib/format";
import type { Session } from "@/lib/session";

export function Shell({ s, nav, children }: { s: Session; nav: { href: string; label: string }[]; children: ReactNode }) {
  const area = s.orgType === "brand_owner" ? "Back office" : s.orgType === "supplier" ? "Supplier portal" : "Retailer portal";
  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--brand)] text-sm font-bold text-white">
              {brand.name.slice(0, 1)}
            </div>
            <div className="leading-tight">
              <div className="text-sm font-semibold">{brand.name}</div>
              <div className="text-xs text-stone-500">{area} · {s.orgName}</div>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Link href="/account" className="hidden text-stone-500 hover:text-stone-800 sm:inline">{s.name}</Link>
            <form action="/logout" method="post">
              <button className="rounded-lg border border-stone-300 px-3 py-1.5 text-stone-700 hover:bg-stone-50">Log out</button>
            </form>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 pb-2">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap rounded-lg px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100 hover:text-stone-900">
              {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Suspense>
          <Flash />
        </Suspense>
        {children}
      </main>
    </div>
  );
}
