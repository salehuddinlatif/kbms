import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Badge, Card, PageTitle, Table, Td } from "@/components/ui";
import { date, rm } from "@/lib/format";

export default async function SupplierPayments() {
  await requireSession("b");
  const sb = await supabaseServer();
  const [{ data: pv }, { data: pay }, { data: inv }, { data: docs }] = await Promise.all([
    sb.from("payment_vouchers").select("id, pv_no, status, approved_at, voucher_lines(amount)").order("approved_at", { ascending: false }),
    sb.from("supplier_payments").select("id, voucher_id, bank_ref, paid_on, amount"),
    sb.from("supplier_invoices").select("id, invoice_no, invoice_date, total_amount, status").order("invoice_date", { ascending: false }),
    sb.from("documents").select("id, doc_no, source_id").eq("doc_type", "PA"),
  ]);
  return (
    <>
      <PageTitle title="Payments" sub="You are paid for quantities the retailer confirmed received in good condition." />
      <Card title="Payments from the brand">
        <Table head={["Voucher", "Amount", "Status", "Paid on", "Bank ref", "Advice"]} empty={!pv?.length}>
          {pv?.map((v) => {
            const p = pay?.find((x) => x.voucher_id === v.id);
            const d = p && docs?.find((x) => x.source_id === p.id);
            return (
              <tr key={v.id}>
                <Td className="font-medium">{v.pv_no}</Td>
                <Td>{rm((v.voucher_lines as { amount: number }[]).reduce((a, l) => a + Number(l.amount), 0))}</Td>
                <Td><Badge v={v.status} /></Td>
                <Td>{date(p?.paid_on)}</Td>
                <Td>{p?.bank_ref ?? "—"}</Td>
                <Td>{p && <Link className="text-[var(--brand)]" href={`/doc/pa/${p.id}`}>{d?.doc_no ?? "View"}</Link>}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      <Card title="Your invoices recorded by the brand" className="mt-4">
        <Table head={["Invoice", "Date", "Amount", "Status"]} empty={!inv?.length}>
          {inv?.map((i) => (
            <tr key={i.id}><Td>{i.invoice_no}</Td><Td>{date(i.invoice_date)}</Td><Td>{rm(i.total_amount)}</Td><Td><Badge v={i.status} /></Td></tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
