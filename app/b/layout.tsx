import { Shell } from "@/components/shell";
import { requireSession } from "@/lib/session";

export default async function SupplierLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession("b");
  return (
    <Shell s={s} nav={[{ href: "/b", label: "Stock" }, { href: "/b/orders", label: "Orders to ship" }, { href: "/b/payments", label: "Payments" }]}>
      {children}
    </Shell>
  );
}
