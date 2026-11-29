import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Button, Card, Field, inputCls, PageTitle } from "@/components/ui";
import { rm } from "@/lib/format";
import { placeOrder } from "./actions";

export default async function NewOrder() {
  const s = await requireSession("c");
  const sb = await supabaseServer();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: skus }, { data: prices }] = await Promise.all([
    sb.from("skus").select("id, sku_code, name, pack_weight_g, packs_per_carton, min_order_qty").order("name"),
    sb.from("retailer_prices").select("sku_id, unit_price, rrp, effective_from, effective_to"),
  ]);
  const priceOf = (id: string) =>
    prices?.find((p) => p.sku_id === id && p.effective_from <= today && (!p.effective_to || p.effective_to > today));
  const items = (skus ?? []).filter((k) => priceOf(k.id));

  return (
    <>
      <PageTitle title="New order" sub="Prices shown are your account prices." />
      <form action={placeOrder} className="space-y-4">
        <Card>
          <div className="divide-y divide-stone-100">
            {items.map((k) => {
              const p = priceOf(k.id)!;
              return (
                <div key={k.id} className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <div className="font-medium">{k.name}</div>
                    <div className="text-xs text-stone-500">
                      {k.sku_code} · {rm(p.unit_price)} / pack{p.rrp ? ` · RRP ${rm(p.rrp)}` : ""}
                      {k.packs_per_carton ? ` · ${k.packs_per_carton} packs/carton` : ""}
                    </div>
                  </div>
                  <input name={`qty_${k.id}`} type="number" min={0} step={1} placeholder="0" className={`${inputCls} w-24 text-right`} />
                </div>
              );
            })}
            {!items.length && <p className="py-6 text-center text-sm text-stone-400">No products available for your account yet.</p>}
          </div>
        </Card>
        <Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Order type">
              <select name="order_type" className={inputCls}>
                {s.allowedModels.map((m) => (
                  <option key={m} value={m}>{m === "outright" ? "Outright (buy)" : "Consignment"}</option>
                ))}
              </select>
            </Field>
            <Field label="Notes (optional)">
              <input name="notes" className={inputCls} placeholder="e.g. deliver before Friday" />
            </Field>
          </div>
        </Card>
        <Button>Submit order</Button>
      </form>
    </>
  );
}
