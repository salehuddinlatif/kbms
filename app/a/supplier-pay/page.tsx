import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { can, requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, qty, rm } from "@/lib/format";
import { approveVoucher, createVoucher, recordSupplierInvoice, recordSupplierPayment } from "../actions";

export default async function SupplierPay() {
  const s = await requireSession("a");
  const sb = await supabaseServer();
  const [{ data: match }, { data: orgs }, { data: skus }, { data: invLines }, { data: pvs }] = await Promise.all([
    sb.from("v_four_way_match").select("*").gt("qty_do", 0),
    sb.from("organizations").select("id, name").eq("org_type", "supplier"),
    sb.from("skus").select("id, name"),
    sb.from("supplier_invoice_lines").select("id, po_line_id, qty_invoiced, supplier_invoices!inner(invoice_no, status)").eq("supplier_invoices.status", "recorded"),
    sb.from("payment_vouchers").select("id, pv_no, supplier_id, status, created_by, created_at, approved_at, voucher_lines(amount), profiles!payment_vouchers_created_by_fkey(full_name)").order("created_at", { ascending: false }).limit(50),
  ]);
  const org = (id: string) => orgs?.find((o) => o.id === id)?.name ?? "—";
  const sku = (id: string) => skus?.find((k) => k.id === id)?.name ?? "—";
  const rows = match ?? [];
  const invoicedQty = (pl: string) => (invLines ?? []).filter((l) => l.po_line_id === pl).reduce((a, l) => a + Number(l.qty_invoiced), 0);
  const needInvoice = rows.filter((r) => Number(r.qty_accepted) > invoicedQty(r.po_line_id));
  const pos = [...new Set(needInvoice.map((r) => r.po_id))];
  const payable = rows.filter((r) => r.match_status === "matched" && Number(r.payable_remaining) > 0);
  const lastInvLine = (pl: string) => (invLines ?? []).filter((l) => l.po_line_id === pl).at(-1)?.id;
  const fin = can.finance(s);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageTitle title="Supplier payments" sub="Suppliers are paid only for quantities the retailer confirmed OK, after matching PO, DO, receipt and supplier invoice." />
      {!fin && <div className="mb-4"><Note>View only. Finance or the owner records invoices and payments.</Note></div>}

      <Card title="1. Record supplier invoices" className="mb-4">
        {!pos.length && <Note>Nothing waiting for a supplier invoice.</Note>}
        <div className="space-y-4">
          {pos.map((poId) => {
            const ls = needInvoice.filter((r) => r.po_id === poId);
            return (
              <form key={poId} action={recordSupplierInvoice} className="rounded-lg border border-stone-200 p-3">
                <input type="hidden" name="supplier_id" value={ls[0].supplier_id} />
                <div className="mb-2 text-sm font-medium">{ls[0].po_no} · {org(ls[0].supplier_id)}</div>
                <Table head={["Product", "Ordered", "Shipped", "Accepted", "Dmg/Miss", "Invoiced qty", "Unit price"]}>
                  {ls.map((r) => (
                    <tr key={r.po_line_id}>
                      <Td>{sku(r.sku_id)}</Td><Td>{qty(r.qty_ordered)}</Td><Td>{qty(r.qty_do)}</Td><Td>{qty(r.qty_accepted)}</Td>
                      <Td>{qty(r.qty_damaged)} / {qty(r.qty_missing)}</Td>
                      <Td><input type="hidden" name="po_line_id" value={r.po_line_id} /><input name={`iq_${r.po_line_id}`} type="number" step="any" min={0} defaultValue={Number(r.qty_do) - invoicedQty(r.po_line_id)} className={`${inputCls} w-24`} /></Td>
                      <Td><input name={`ip_${r.po_line_id}`} type="number" step="0.0001" min={0} defaultValue={r.po_unit_cost} className={`${inputCls} w-24`} /></Td>
                    </tr>
                  ))}
                </Table>
                {fin && (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <Field label="Supplier invoice no"><input name="invoice_no" required className={inputCls} /></Field>
                    <Field label="Invoice date"><input name="invoice_date" type="date" required defaultValue={today} className={inputCls} /></Field>
                    <Button variant="ghost">Record invoice</Button>
                  </div>
                )}
                <p className="mt-2 text-xs text-stone-500">Enter what the supplier actually invoiced. If it is more than accepted, the line is held automatically.</p>
              </form>
            );
          })}
        </div>
      </Card>

      <Card title="2. Four-way match" className="mb-4">
        <form action={createVoucher} className="space-y-3">
          <Table head={["", "PO", "Supplier / product", "Accepted", "Invoiced", "Status", "Eligible", "Already in vouchers", "Payable"]} empty={!rows.length}>
            {rows.map((r) => {
              const il = lastInvLine(r.po_line_id);
              const ok = r.match_status === "matched" && Number(r.payable_remaining) > 0 && il;
              return (
                <tr key={r.po_line_id}>
                  <Td>{ok && fin && <input type="checkbox" name="pick" value={`${il}|${r.payable_remaining}|${r.supplier_id}`} defaultChecked />}</Td>
                  <Td>{r.po_no}</Td><Td>{org(r.supplier_id)}<div className="text-xs text-stone-500">{sku(r.sku_id)}</div></Td>
                  <Td>{qty(r.qty_accepted)}</Td><Td>{qty(r.qty_invoiced)}</Td><Td><Badge v={r.match_status} /></Td>
                  <Td>{rm(r.eligible_amount)}</Td><Td>{rm(r.committed_amount)}</Td><Td className="font-medium">{rm(r.payable_remaining)}</Td>
                </tr>
              );
            })}
          </Table>
          {fin && payable.length > 0 && <Button>Create payment voucher from ticked lines</Button>}
        </form>
      </Card>

      <Card title="3. Vouchers">
        <Table head={["Voucher", "Supplier", "Amount", "Prepared by", "Status", "Action"]} empty={!pvs?.length}>
          {pvs?.map((v) => {
            const amt = (v.voucher_lines as { amount: number }[]).reduce((a, l) => a + Number(l.amount), 0);
            return (
              <tr key={v.id}>
                <Td className="font-medium">{v.pv_no ?? "(pending)"}</Td>
                <Td>{org(v.supplier_id)}</Td><Td>{rm(amt)}</Td>
                <Td>{(v.profiles as unknown as { full_name: string })?.full_name}<div className="text-xs text-stone-500">{date(v.created_at)}</div></Td>
                <Td><Badge v={v.status} /></Td>
                <Td>
                  {fin && v.status === "pending_approval" && (v.created_by === s.userId
                    ? <span className="text-xs text-stone-500">Needs another approver</span>
                    : <form action={approveVoucher}><input type="hidden" name="voucher_id" value={v.id} /><Button variant="ghost">Approve</Button></form>)}
                  {fin && v.status === "approved" && (
                    <form action={recordSupplierPayment} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="voucher_id" value={v.id} />
                      <input type="hidden" name="amount" value={amt.toFixed(2)} />
                      <input name="bank_ref" required placeholder="Bank ref" className={`${inputCls} w-28`} />
                      <input name="paid_on" type="date" required defaultValue={today} className={`${inputCls} w-36`} />
                      <input name="slip" type="file" required accept="image/*,application/pdf" className="w-44 text-xs" />
                      <Button variant="ghost">Record bank payment</Button>
                    </form>
                  )}
                  {v.status === "paid" && <Link className="text-[var(--brand)]" href="/a/supplier-pay">Paid</Link>}
                </Td>
              </tr>
            );
          })}
        </Table>
        <div className="mt-3"><Note>KBMS never moves money. Transfer from the bank yourself, then record the reference and slip here.</Note></div>
      </Card>
    </>
  );
}
