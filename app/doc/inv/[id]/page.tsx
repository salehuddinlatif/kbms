import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getSession } from "@/lib/session";
import { DocPage, DocTable } from "@/components/doc";
import { date, qty, rm } from "@/lib/format";

export default async function Invoice({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await getSession())) notFound();
  const sb = await supabaseServer();
  const { data: inv } = await sb
    .from("invoices")
    .select("invoice_no, invoice_type, invoice_date, due_date, total, retailer_id, invoice_lines(qty, unit_price, amount, skus(name, sku_code))")
    .eq("id", id)
    .maybeSingle();
  if (!inv) notFound();
  const [{ data: org }, { data: bal }] = await Promise.all([
    sb.from("organizations").select("name, legal_name, address, phone").eq("id", inv.retailer_id).maybeSingle(),
    sb.from("v_invoice_balance").select("paid, outstanding").eq("invoice_id", id).maybeSingle(),
  ]);
  type L = { qty: number; unit_price: number; amount: number; skus: { name: string; sku_code: string } };
  const lines = inv.invoice_lines as unknown as L[];
  return (
    <DocPage
      title="Invoice"
      number={inv.invoice_no}
      to={<><div className="text-stone-500">Bill to</div><div className="font-medium">{org?.legal_name || org?.name}</div><div className="whitespace-pre-line">{org?.address}</div><div>{org?.phone}</div></>}
      meta={[["Date", date(inv.invoice_date)], ["Due", date(inv.due_date)], ["Type", inv.invoice_type === "outright" ? "Sale" : "Consignment sales"]]}
      footer={<>Please pay to the bank account stated by {process.env.NEXT_PUBLIC_BRAND_NAME} and upload the proof in the retailer portal. {process.env.NEXT_PUBLIC_BANK_DETAILS ?? ""}</>}
    >
      <DocTable head={["#", "Product", "Qty", "Unit price", "Amount"]} rows={lines.map((l, i) => [i + 1, <>{l.skus.name}<div className="text-xs text-stone-500">{l.skus.sku_code}</div></>, qty(l.qty), rm(l.unit_price), rm(l.amount)])} />
      <div className="ml-auto mt-4 w-64 space-y-1 text-right">
        <div className="flex justify-between font-semibold"><span>Total</span><span>{rm(inv.total)}</span></div>
        <div className="flex justify-between text-stone-500"><span>Paid</span><span>{rm(bal?.paid ?? 0)}</span></div>
        <div className="flex justify-between"><span>Balance due</span><span>{rm(bal?.outstanding ?? inv.total)}</span></div>
      </div>
    </DocPage>
  );
}
