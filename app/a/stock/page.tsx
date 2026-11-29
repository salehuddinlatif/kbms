import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Card, PageTitle, Table, Td } from "@/components/ui";
import { date, dateTime, qty } from "@/lib/format";

export default async function Stock() {
  await requireSession("a");
  const sb = await supabaseServer();
  const [{ data: atp }, { data: orgs }, { data: skus }, { data: onhand }, { data: lastUpd }] = await Promise.all([
    sb.from("v_supplier_atp").select("*"),
    sb.from("organizations").select("id, name, org_type"),
    sb.from("skus").select("id, name, sku_code"),
    sb.from("v_stock_on_hand").select("*").in("location_type", ["retailer_store", "supplier_store", "in_transit", "loss"]),
    sb.from("stock_movements").select("from_location, to_location, created_at, movement_type").in("movement_type", ["supplier_stock_in", "supplier_count_adjust"]).order("created_at", { ascending: false }).limit(200),
  ]);
  const org = (id: string | null) => orgs?.find((o) => o.id === id)?.name ?? "—";
  const sku = (id: string) => skus?.find((k) => k.id === id)?.name ?? "—";
  const consign = (onhand ?? []).filter((r) => r.location_type === "retailer_store" && r.owner === "brand" && r.stock_status === "available");
  const problem = (onhand ?? []).filter((r) => ["damaged", "missing"].includes(r.stock_status));
  const nearExp = (onhand ?? []).filter((r) => r.location_type === "supplier_store" && r.near_expiry);
  const { data: locs } = await sb.from("locations").select("id, org_id");
  const lastFor = (supplier: string) => {
    const loc = locs?.find((l) => l.org_id === supplier)?.id;
    return lastUpd?.find((m) => m.to_location === loc || m.from_location === loc)?.created_at;
  };
  const suppliers = [...new Set((atp ?? []).map((a) => a.supplier_id))];

  return (
    <>
      <PageTitle title="Stock" sub="Supplier stock is reported by each supplier. Check the last update before relying on it." />
      {suppliers.map((sid) => (
        <Card key={sid} title={org(sid)} action={<span className="text-xs text-stone-500">last stock update {dateTime(lastFor(sid))}</span>} className="mb-4">
          <Table head={["Product", "On hand", "Promised (not shipped)", "Free to promise"]}>
            {atp?.filter((a) => a.supplier_id === sid).map((a) => (
              <tr key={a.sku_id}>
                <Td>{sku(a.sku_id)}</Td><Td>{qty(a.qty_on_hand)}</Td><Td>{qty(a.qty_committed)}</Td>
                <Td className={Number(a.qty_atp) < 0 ? "font-semibold text-rose-700" : "font-medium"}>{qty(a.qty_atp)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      ))}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Consignment stock at retailers (owned by us)">
          <Table head={["Retailer", "Product", "Batch / expiry", "Packs"]} empty={!consign.length}>
            {consign.map((r, i) => (
              <tr key={i}><Td>{org(r.org_id)}</Td><Td>{sku(r.sku_id)}</Td><Td>{r.batch_no}<div className="text-xs text-stone-500">{date(r.expiry_date)}</div></Td><Td>{qty(r.qty)}</Td></tr>
            ))}
          </Table>
        </Card>
        <Card title="Damaged / missing in delivery (pending resolution)">
          <Table head={["Where", "Product", "Batch", "Status", "Packs"]} empty={!problem.length}>
            {problem.map((r, i) => (
              <tr key={i}><Td>{r.org_id ? org(r.org_id) : "Courier / lost"}</Td><Td>{sku(r.sku_id)}</Td><Td>{r.batch_no}</Td><Td>{r.stock_status}</Td><Td>{qty(r.qty)}</Td></tr>
            ))}
          </Table>
        </Card>
        <Card title="Near expiry at suppliers">
          <Table head={["Supplier", "Product", "Batch", "Expiry", "Packs"]} empty={!nearExp.length}>
            {nearExp.map((r, i) => (
              <tr key={i}><Td>{org(r.org_id)}</Td><Td>{sku(r.sku_id)}</Td><Td>{r.batch_no}</Td><Td className="text-amber-700">{date(r.expiry_date)}</Td><Td>{qty(r.qty)}</Td></tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
