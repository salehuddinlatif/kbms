import { supabaseServer } from "@/lib/supabase/server";
import { can, requireSession } from "@/lib/session";
import { Badge, Button, Card, Field, inputCls, Note, PageTitle, Table, Td } from "@/components/ui";
import { date, rm } from "@/lib/format";
import { createOrg, createPriceList, createSku, createUser, setPrice, setUserActive, updateRetailer } from "../actions";
import { redirect } from "next/navigation";

const ROLES_FOR: Record<string, string[]> = {
  brand_owner: ["owner", "admin", "sales_ops", "inventory", "finance"],
  supplier: ["supplier_user"],
  retailer: ["retailer_user"],
};

export default async function Setup() {
  const s = await requireSession("a");
  if (!can.setup(s)) redirect("/a");
  const sb = await supabaseServer();
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: orgs }, { data: users }, { data: skus }, { data: lists }, { data: sp }, { data: rp }] = await Promise.all([
    sb.from("organizations").select("*").order("org_type").order("name"),
    sb.from("profiles").select("id, full_name, role, org_id, is_active, phone").order("full_name"),
    sb.from("skus").select("*").order("name"),
    sb.from("price_lists").select("*").order("code"),
    sb.from("supplier_prices").select("*").eq("status", "approved").order("effective_from", { ascending: false }),
    sb.from("retailer_prices").select("*").order("effective_from", { ascending: false }),
  ]);
  const org = (id: string) => orgs?.find((o) => o.id === id);
  const sku = (id: string) => skus?.find((k) => k.id === id)?.name ?? "—";
  const retailers = (orgs ?? []).filter((o) => o.org_type === "retailer");
  const suppliers = (orgs ?? []).filter((o) => o.org_type === "supplier");
  const current = <T extends { effective_from: string; effective_to: string | null }>(r: T) => r.effective_from <= today && (!r.effective_to || r.effective_to > today);

  return (
    <>
      <PageTitle title="Setup" sub="Retailers, suppliers, users, products and prices" />
      <nav className="mb-4 flex flex-wrap gap-2 text-sm">
        {["retailers", "suppliers", "users", "products", "prices"].map((x) => (
          <a key={x} href={`#${x}`} className="rounded-full border border-stone-200 bg-white px-3 py-1 capitalize">{x}</a>
        ))}
      </nav>

      <Card title="Retailers" className="mb-4" >
        <div id="retailers" />
        <Table head={["Retailer", "Price list", "Order types", "Credit limit (RM)", "Terms (days)", "Status", ""]} empty={!retailers.length}>
          {retailers.map((r) => (
            <tr key={r.id}>
              <Td><div className="font-medium">{r.name}</div><div className="text-xs text-stone-500">{r.code} · {r.phone}</div></Td>
              <Td colSpan={6}>
                <form action={updateRetailer} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="org_id" value={r.id} />
                  <select name="price_list_id" defaultValue={r.price_list_id ?? ""} className={`${inputCls} w-32`}>
                    <option value="">—</option>
                    {lists?.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
                  </select>
                  <label className="text-xs"><input type="checkbox" name="models" value="outright" defaultChecked={r.allowed_models.includes("outright")} /> outright</label>
                  <label className="text-xs"><input type="checkbox" name="models" value="consignment" defaultChecked={r.allowed_models.includes("consignment")} /> consignment</label>
                  <input name="credit_limit" type="number" step="0.01" defaultValue={r.credit_limit ?? ""} placeholder="no limit" className={`${inputCls} w-28`} />
                  <input name="terms" type="number" defaultValue={r.payment_terms_days ?? ""} className={`${inputCls} w-20`} />
                  <select name="status" defaultValue={r.status} className={`${inputCls} w-28`}>
                    {["prospect", "active", "on_hold", "closed"].map((x) => <option key={x}>{x}</option>)}
                  </select>
                  <Button variant="ghost">Save</Button>
                </form>
              </Td>
            </tr>
          ))}
        </Table>
        <form action={createOrg} className="mt-4 grid gap-2 border-t border-stone-100 pt-4 sm:grid-cols-4">
          <input type="hidden" name="org_type" value="retailer" />
          <input name="code" required placeholder="Code (e.g. C-KL01)" className={inputCls} />
          <input name="name" required placeholder="Shop name" className={inputCls} />
          <input name="legal_name" placeholder="Company name (for invoices)" className={inputCls} />
          <input name="phone" placeholder="Phone / WhatsApp" className={inputCls} />
          <input name="address" placeholder="Delivery address" className={`${inputCls} sm:col-span-2`} />
          <select name="price_list_id" className={inputCls} defaultValue={lists?.[0]?.id}>
            {lists?.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
          </select>
          <div className="flex items-center gap-3 text-xs">
            <label><input type="checkbox" name="models" value="outright" defaultChecked /> outright</label>
            <label><input type="checkbox" name="models" value="consignment" /> consignment</label>
          </div>
          <input name="credit_limit" type="number" step="0.01" placeholder="Credit limit RM (blank = none)" className={inputCls} />
          <input name="terms" type="number" placeholder="Payment terms (days)" className={inputCls} />
          <div><Button>Add retailer</Button></div>
        </form>
      </Card>

      <Card title="Suppliers (hidden from retailers)" className="mb-4">
        <div id="suppliers" />
        <Table head={["Supplier", "Phone", "Address", "Status"]} empty={!suppliers.length}>
          {suppliers.map((o) => (
            <tr key={o.id}><Td><div className="font-medium">{o.name}</div><div className="text-xs text-stone-500">{o.code}</div></Td><Td>{o.phone}</Td><Td>{o.address}</Td><Td><Badge v={o.status} /></Td></tr>
          ))}
        </Table>
        <form action={createOrg} className="mt-4 grid gap-2 border-t border-stone-100 pt-4 sm:grid-cols-4">
          <input type="hidden" name="org_type" value="supplier" />
          <input name="code" required placeholder="Code (e.g. B-01)" className={inputCls} />
          <input name="name" required placeholder="Supplier name" className={inputCls} />
          <input name="phone" placeholder="Phone / WhatsApp" className={inputCls} />
          <input name="address" placeholder="Address" className={inputCls} />
          <div><Button>Add supplier</Button></div>
        </form>
      </Card>

      <Card title="Users" className="mb-4">
        <div id="users" />
        <Table head={["Name", "Organisation", "Role", "Status", ""]} empty={!users?.length}>
          {users?.map((u) => (
            <tr key={u.id}>
              <Td>{u.full_name}<div className="text-xs text-stone-500">{u.phone}</div></Td>
              <Td>{org(u.org_id)?.name}</Td>
              <Td>{u.role.replace("_", " ")}</Td>
              <Td><Badge v={u.is_active ? "active" : "closed"} /></Td>
              <Td>
                {u.id !== s.userId && (
                  <form action={setUserActive}>
                    <input type="hidden" name="user_id" value={u.id} />
                    <input type="hidden" name="active" value={u.is_active ? "false" : "true"} />
                    <Button variant={u.is_active ? "danger" : "ghost"}>{u.is_active ? "Deactivate" : "Activate"}</Button>
                  </form>
                )}
              </Td>
            </tr>
          ))}
        </Table>
        <form action={createUser} className="mt-4 grid gap-2 border-t border-stone-100 pt-4 sm:grid-cols-3">
          <input name="full_name" required placeholder="Full name" className={inputCls} />
          <input name="email" type="email" required placeholder="Email (login)" className={inputCls} />
          <input name="phone" placeholder="Phone" className={inputCls} />
          <select name="org_id" required className={inputCls} defaultValue="">
            <option value="" disabled>Organisation…</option>
            {orgs?.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.org_type.replace("_", " ")})</option>)}
          </select>
          <select name="role" required className={inputCls} defaultValue="">
            <option value="" disabled>Role…</option>
            {Object.entries(ROLES_FOR).map(([t, rs]) => (
              <optgroup key={t} label={t.replace("_", " ")}>{rs.map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}</optgroup>
            ))}
          </select>
          <input name="password" required minLength={10} placeholder="Temporary password (10+ chars)" className={inputCls} />
          <div className="sm:col-span-3"><Note>Role must match the organisation: brand staff roles for your company, supplier user for suppliers, retailer user for retailers.</Note></div>
          <div><Button>Create user</Button></div>
        </form>
      </Card>

      <Card title="Products" className="mb-4">
        <div id="products" />
        <Table head={["Code", "Name", "Weight (g)", "Shelf life (days)", "Packs/carton", "Status"]} empty={!skus?.length}>
          {skus?.map((k) => (
            <tr key={k.id}><Td className="font-mono text-xs">{k.sku_code}</Td><Td>{k.name}</Td><Td>{k.pack_weight_g ?? "—"}</Td><Td>{k.shelf_life_days ?? "—"}</Td><Td>{k.packs_per_carton ?? "—"}</Td><Td><Badge v={k.status} /></Td></tr>
          ))}
        </Table>
        <form action={createSku} className="mt-4 grid gap-2 border-t border-stone-100 pt-4 sm:grid-cols-4">
          <input name="sku_code" required placeholder="SKU code" className={inputCls} />
          <input name="name" required placeholder="Product name" className={`${inputCls} sm:col-span-2`} />
          <input name="barcode" placeholder="Barcode" className={inputCls} />
          <input name="weight" type="number" step="any" placeholder="Pack weight (g)" className={inputCls} />
          <input name="shelf_life" type="number" placeholder="Shelf life (days)" className={inputCls} />
          <input name="per_carton" type="number" placeholder="Packs per carton" className={inputCls} />
          <div><Button>Add product</Button></div>
        </form>
      </Card>

      <Card title="Prices">
        <div id="prices" />
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold">Supplier cost (what we pay)</h3>
            <Table head={["Supplier", "Product", "Cost", "From"]} empty={!sp?.filter(current).length}>
              {sp?.filter(current).map((p) => (
                <tr key={p.id}><Td>{org(p.supplier_id)?.name}</Td><Td>{sku(p.sku_id)}</Td><Td>{rm(p.unit_cost)}</Td><Td>{date(p.effective_from)}</Td></tr>
              ))}
            </Table>
            <form action={setPrice} className="mt-3 grid grid-cols-2 gap-2">
              <input type="hidden" name="kind" value="supplier" />
              <select name="key_id" required className={inputCls}>{suppliers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
              <select name="sku_id" required className={inputCls}>{skus?.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>
              <input name="price" type="number" step="0.0001" required placeholder="Cost per pack" className={inputCls} />
              <input name="effective_from" type="date" required defaultValue={today} className={inputCls} />
              <div><Button variant="ghost">Set cost</Button></div>
            </form>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Retailer prices (what retailers pay)</h3>
            <Table head={["List", "Product", "Price", "RRP", "From"]} empty={!rp?.filter(current).length}>
              {rp?.filter(current).map((p) => (
                <tr key={p.id}><Td>{lists?.find((l) => l.id === p.price_list_id)?.code}</Td><Td>{sku(p.sku_id)}</Td><Td>{rm(p.unit_price)}</Td><Td>{rm(p.rrp)}</Td><Td>{date(p.effective_from)}</Td></tr>
              ))}
            </Table>
            <form action={setPrice} className="mt-3 grid grid-cols-2 gap-2">
              <input type="hidden" name="kind" value="retailer" />
              <select name="key_id" required className={inputCls}>{lists?.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
              <select name="sku_id" required className={inputCls}>{skus?.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>
              <input name="price" type="number" step="0.0001" required placeholder="Price per pack" className={inputCls} />
              <input name="rrp" type="number" step="0.01" placeholder="RRP (optional)" className={inputCls} />
              <input name="effective_from" type="date" required defaultValue={today} className={inputCls} />
              <div><Button variant="ghost">Set price</Button></div>
            </form>
            <form action={createPriceList} className="mt-4 flex flex-wrap gap-2 border-t border-stone-100 pt-3">
              <input name="code" required placeholder="List code (e.g. STD)" className={`${inputCls} w-32`} />
              <input name="name" required placeholder="Name" className={`${inputCls} w-48`} />
              <Button variant="ghost">Add price list</Button>
            </form>
          </div>
        </div>
        <div className="mt-4"><Note>A new price applies from its start date. The previous price is closed automatically, and old orders keep the price they were placed at.</Note></div>
      </Card>
    </>
  );
}
