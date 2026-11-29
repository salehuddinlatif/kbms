import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Button, Card, Field, inputCls, Note, PageTitle } from "@/components/ui";
import { createOrderOnBehalf } from "../../actions";

export default async function NewOrderOnBehalf() {
  await requireSession("a");
  const sb = await supabaseServer();
  const [{ data: retailers }, { data: skus }] = await Promise.all([
    sb.from("organizations").select("id, name, code").eq("org_type", "retailer").eq("status", "active").order("name"),
    sb.from("skus").select("id, name, sku_code").eq("status", "active").order("name"),
  ]);
  return (
    <>
      <PageTitle title="Key in order" sub="For orders received by WhatsApp or phone. Prices come from the retailer's price list." />
      <form action={createOrderOnBehalf} className="space-y-4">
        <Card>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Retailer">
              <select name="retailer_id" required className={inputCls} defaultValue="">
                <option value="" disabled>Choose…</option>
                {retailers?.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.code})</option>)}
              </select>
            </Field>
            <Field label="Order type">
              <select name="order_type" className={inputCls}><option value="outright">Outright</option><option value="consignment">Consignment</option></select>
            </Field>
            <Field label="Notes"><input name="notes" className={inputCls} placeholder="e.g. WhatsApp 29/11 10:15am" /></Field>
          </div>
        </Card>
        <Card title="Products">
          <div className="divide-y divide-stone-100">
            {skus?.map((k) => (
              <div key={k.id} className="flex items-center justify-between py-2.5">
                <div>{k.name}<span className="ml-2 text-xs text-stone-500">{k.sku_code}</span></div>
                <input name={`qty_${k.id}`} type="number" min={0} placeholder="0" className={`${inputCls} w-24 text-right`} />
              </div>
            ))}
          </div>
        </Card>
        <Note>You cannot approve an order you keyed in yourself. Another staff member approves it.</Note>
        <Button>Create order</Button>
      </form>
    </>
  );
}
