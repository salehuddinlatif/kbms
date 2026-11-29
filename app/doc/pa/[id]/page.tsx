import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getSession } from "@/lib/session";
import { DocPage, DocTable } from "@/components/doc";
import { date, rm } from "@/lib/format";

export default async function PaymentAdvice({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s || s.orgType === "retailer") notFound();
  const sb = await supabaseServer();
  const { data: p } = await sb
    .from("supplier_payments")
    .select("id, bank_ref, paid_on, amount, payment_vouchers(pv_no, supplier_id, organizations(name), voucher_lines(amount, po_lines(purchase_orders(po_no), skus(name)), supplier_invoice_lines(supplier_invoices(invoice_no))))")
    .eq("id", id)
    .maybeSingle();
  if (!p) notFound();
  const { data: doc } = await sb.from("documents").select("doc_no").eq("doc_type", "PA").eq("source_id", id).maybeSingle();
  type VL = { amount: number; po_lines: { purchase_orders: { po_no: string }; skus: { name: string } }; supplier_invoice_lines: { supplier_invoices: { invoice_no: string } } };
  const pv = p.payment_vouchers as unknown as { pv_no: string; organizations: { name: string }; voucher_lines: VL[] };
  return (
    <DocPage
      title="Payment Advice"
      number={doc?.doc_no ?? pv.pv_no}
      to={<><div className="text-stone-500">Paid to</div><div className="font-medium">{pv.organizations.name}</div></>}
      meta={[["Paid on", date(p.paid_on)], ["Bank ref", p.bank_ref], ["Voucher", pv.pv_no]]}
    >
      <DocTable head={["PO", "Your invoice", "Product", "Amount"]} rows={pv.voucher_lines.map((l) => [l.po_lines.purchase_orders.po_no, l.supplier_invoice_lines.supplier_invoices.invoice_no, l.po_lines.skus.name, rm(l.amount)])} />
      <div className="mt-4 text-right font-semibold">Total paid {rm(p.amount)}</div>
    </DocPage>
  );
}
