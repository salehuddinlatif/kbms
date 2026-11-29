import { Shell } from "@/components/shell";
import { requireSession } from "@/lib/session";

export default async function RetailerLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession("c");
  const nav = [
    { href: "/c", label: "New order" },
    { href: "/c/orders", label: "My orders" },
    { href: "/c/invoices", label: "Invoices" },
    { href: "/c/pay", label: "Payments" },
    ...(s.allowedModels.includes("consignment") ? [{ href: "/c/consignment", label: "Consignment" }, { href: "/c/programme", label: "Programme" }] : []),
  ];
  return <Shell s={s} nav={nav}>{children}</Shell>;
}
