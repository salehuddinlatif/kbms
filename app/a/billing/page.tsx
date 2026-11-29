import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { can, requireSession } from "@/lib/session";
import { Badge, Button, Card, inputCls, PageTitle, Table, Td } from "@/components/ui";
import { date, qty, rm } from "@/lib/format";
import { verifyPayment, verifySellout } from "../actions";

export default async function Billing() {
  const s = await requireSession("a");
  const sb = await supabaseServer();
  const [{ data: inv }, { data: bal }, { data: pays }, { data: reps }, { data: orgs }, { data: skus }] = await Promise.all([
    sb.from("invoices").select("id, invoice_no, retailer_id, invoice_type, invoice_date, due_date, total").eq("status", "issued").order("invoice_date"),
    sb.from("v_invoice_balance").select("invoice_id, outstanding"),
    sb.from("retailer_payments").select("id, retailer_id, amount, paid_on, reference, evidence_path, status, created_at").order("created_at", { ascending: false }).limit(50),
    sb.from("sellout_reports").select("id, retailer_id, period_end, status, submitted_at, sellout_lines(sku_id, qty_sold)").eq("status", "submitted"),
    sb.from("organizations").select("id, name").eq("org_type", "retailer"),
    sb.from("skus").select("id, name"),
  ]);
  const org = (id: string) => orgs?.find((o) => o.id === id)?.name ?? "—";
  const out = (id: string) => Number(bal?.find((b) => b.invoice_id === id)?.outstanding ?? 0);
  const openInv = (inv ?? []).filter((i) => out(i.id) > 0);
  const today = new Date().toISOString().slice(0, 10);
  const byRetailer = new Map<string, { total: number; overdue: number }>();
  openInv.forEach((i) => {
    const r = byRetailer.get(i.retailer_id) ?? { total: 0, overdue: 0 };
    r.total += out(i.id);
    if (i.due_date && i.due_date < today) r.overdue += out(i.id);
    byRetailer.set(i.retailer_id, r);
  });
  const pending = (pays ?? []).filter((p) => p.status === "submitted");

  return (
    <>
      <PageTitle title="Billing & collections" />
      {pending.length > 0 && (
        <Card title={`Payments to verify (${pending.length})`} className="mb-4">
          <div className="space-y-4">
            {pending.map((p) => {
              let left = Number(p.amount);
              const mine = openInv.filter((i) => i.retailer_id === p.retailer_id);
              return (
                <form key={p.id} action={verifyPayment} className="rounded-lg border border-stone-200 p-3">
                  <input type="hidden" name="payment_id" value={p.id} />
                  <div className="mb-2 flex flex-wrap justify-between gap-2 text-sm">
                    <div><span className="font-medium">{org(p.retailer_id)}</span> · {rm(p.amount)} · paid {date(p.paid_on)} · ref {p.reference ?? "—"}</div>
                    <Link className="text-[var(--brand)]" href={`/evidence?path=${encodeURIComponent(p.evidence_path)}`}>View proof</Link>
                  </div>
                  <Table head={["Invoice", "Due", "Outstanding", "Allocate"]} empty={!mine.length}>
                    {mine.map((i) => {
                      const a = Math.min(left, out(i.id));
                      left -= a;
                      return (
                        <tr key={i.id}>
                          <Td>{i.invoice_no}</Td><Td>{date(i.due_date)}</Td><Td>{rm(out(i.id))}</Td>
                          <Td><input type="hidden" name="invoice_id" value={i.id} /><input name={`alloc_${i.id}`} type="number" step="0.01" min={0} defaultValue={a.toFixed(2)} className={`${inputCls} w-28`} /></Td>
                        </tr>
                      );
                    })}
                  </Table>
                  <div className="mt-2">{can.finance(s) ? <Button>Verify & allocate</Button> : <span className="text-xs text-stone-500">Finance verifies payments.</span>}</div>
                </form>
              );
            })}
          </div>
        </Card>
      )}

      {reps && reps.length > 0 && (
        <Card title={`Consignment sales reports to verify (${reps.length})`} className="mb-4">
          <Table head={["Retailer", "Up to", "Products sold", ""]}>
            {reps.map((r) => (
              <tr key={r.id}>
                <Td>{org(r.retailer_id)}</Td><Td>{date(r.period_end)}</Td>
                <Td>{(r.sellout_lines as { sku_id: string; qty_sold: number }[]).map((l) => `${skus?.find((k) => k.id === l.sku_id)?.name}: ${qty(l.qty_sold)}`).join(", ")}</Td>
                <Td><form action={verifySellout}><input type="hidden" name="report_id" value={r.id} /><Button variant="ghost">Verify & invoice</Button></form></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Receivables by retailer">
          <Table head={["Retailer", "Outstanding", "Overdue"]} empty={!byRetailer.size}>
            {[...byRetailer.entries()].sort((a, b) => b[1].total - a[1].total).map(([rid, v]) => (
              <tr key={rid}><Td>{org(rid)}</Td><Td>{rm(v.total)}</Td><Td className={v.overdue > 0 ? "text-rose-700" : ""}>{rm(v.overdue)}</Td></tr>
            ))}
          </Table>
        </Card>
        <Card title="Open invoices" className="lg:col-span-2">
          <Table head={["Invoice", "Retailer", "Type", "Due", "Total", "Outstanding"]} empty={!openInv.length}>
            {openInv.map((i) => (
              <tr key={i.id}>
                <Td><Link className="text-[var(--brand)]" href={`/doc/inv/${i.id}`}>{i.invoice_no}</Link></Td>
                <Td>{org(i.retailer_id)}</Td><Td><Badge v={i.invoice_type === "outright" ? "outright" : "consignment"} /></Td>
                <Td className={i.due_date && i.due_date < today ? "text-rose-700" : ""}>{date(i.due_date)}</Td>
                <Td>{rm(i.total)}</Td><Td className="font-medium">{rm(out(i.id))}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
