import { Shell } from "@/components/shell";
import { can, requireSession } from "@/lib/session";

export default async function BrandLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession("a");
  const nav = [
    { href: "/a", label: "Overview" },
    { href: "/a/orders", label: "Orders" },
    { href: "/a/stock", label: "Stock" },
    { href: "/a/billing", label: "Billing & collections" },
    { href: "/a/programme", label: "Programme" },
    ...(can.finance(s) || s.role === "admin" ? [{ href: "/a/supplier-pay", label: "Supplier payments" }] : []),
    ...(can.setup(s) ? [{ href: "/a/setup", label: "Setup" }] : []),
  ];
  return <Shell s={s} nav={nav}>{children}</Shell>;
}
