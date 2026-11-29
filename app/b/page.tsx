import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Button, Card, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, dateTime, qty } from "@/lib/format";
import { stockCount, stockIn } from "./actions";

export default async function SupplierStock() {
  const s = await requireSession("b");
  const sb = await supabaseServer();
  const [{ data: skus }, { data: batches }, { data: bal }, { data: atp }, { data: last }] = await Promise.all([
    sb.from("skus").select("id, sku_code, name").order("name"),
    sb.from("batches").select("id, sku_id, batch_no, expiry_date, recalled"),
    sb.from("stock_balances").select("batch_id, sku_id, qty, stock_status, owner, updated_at").eq("stock_status", "available").eq("owner", "supplier"),
    sb.from("v_supplier_atp").select("*").eq("supplier_id", s.orgId),
    sb.from("stock_movements").select("created_at").order("created_at", { ascending: false }).limit(1),
  ]);
  const skuName = (id: string) => skus?.find((k) => k.id === id)?.name ?? "—";
  const rows = (bal ?? [])
    .filter((b) => Number(b.qty) > 0)
    .map((b) => ({ ...b, batch: batches?.find((x) => x.id === b.batch_id) }))
    .sort((a, b) => (a.batch?.expiry_date ?? "").localeCompare(b.batch?.expiry_date ?? ""));
  const today = new Date();

  return (
    <>
      <PageTitle title="Stock" sub={`Keep this up to date so orders can be confirmed. Last update: ${dateTime(last?.[0]?.created_at)}`} />
      <div className="grid gap-4 lg:grid-cols-5">
        <Card title="Available to promise" className="lg:col-span-2">
          <Table head={["Product", "On hand", "Promised", "Free"]} empty={!atp?.length}>
            {atp?.map((a) => (
              <tr key={a.sku_id}>
                <Td>{skuName(a.sku_id)}</Td><Td>{qty(a.qty_on_hand)}</Td><Td>{qty(a.qty_committed)}</Td>
                <Td className={Number(a.qty_atp) < 0 ? "font-semibold text-rose-700" : "font-medium"}>{qty(a.qty_atp)}</Td>
              </tr>
            ))}
          </Table>
          <div className="mt-3"><Note>Promised = ordered by the brand but not shipped yet. A negative number means you have promised more than you have.</Note></div>
        </Card>
        <Card title="Add new stock" className="lg:col-span-3">
          <form action={stockIn} className="space-y-2">
            <input type="hidden" name="request_id" value={crypto.randomUUID()} />
            {[0, 1, 2].map((i) => (
              <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <select name={`sku_${i}`} className={`${inputCls} col-span-2 sm:col-span-1`} defaultValue="">
                  <option value="">Product…</option>
                  {skus?.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                </select>
                <input name={`batch_${i}`} placeholder="Batch no" className={inputCls} />
                <input name={`mfg_${i}`} type="date" title="Manufacture date" className={inputCls} />
                <input name={`exp_${i}`} type="date" title="Expiry date" className={inputCls} />
                <input name={`qty_${i}`} type="number" min={0} placeholder="Packs" className={inputCls} />
              </div>
            ))}
            <p className="text-xs text-stone-500">Columns: product · batch no · manufacture date · expiry date · packs</p>
            <Button>Add stock</Button>
          </form>
        </Card>
      </div>

      <Card title="Stock by batch" className="mt-4">
        <Table head={["Product", "Batch", "Expiry", "Packs", "Stock count"]} empty={!rows.length}>
          {rows.map((r) => {
            const days = r.batch ? Math.round((new Date(r.batch.expiry_date).getTime() - today.getTime()) / 86400000) : 0;
            return (
              <tr key={r.batch_id}>
                <Td>{skuName(r.sku_id)}</Td>
                <Td className="font-mono text-xs">{r.batch?.batch_no}</Td>
                <Td className={days <= 30 ? "text-amber-700" : ""}>{date(r.batch?.expiry_date)}<div className="text-xs text-stone-500">{days} days</div></Td>
                <Td className="font-medium">{qty(r.qty)}</Td>
                <Td>
                  <form action={stockCount} className="flex flex-wrap gap-2">
                    <input type="hidden" name="request_id" value={crypto.randomUUID()} />
                    <input type="hidden" name="batch_id" value={r.batch_id} />
                    <input name="counted" type="number" min={0} required placeholder="Actual" className={`${inputCls} w-24`} />
                    <input name="reason" required placeholder="Reason" className={`${inputCls} w-36`} />
                    <Button variant="ghost">Save</Button>
                  </form>
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
