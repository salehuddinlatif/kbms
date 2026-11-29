import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Card, Note, PageTitle, Table, Td } from "@/components/ui";
import { ProgrammeTerms } from "@/components/programme";
import { qty, rm } from "@/lib/format";
import type { CommTier, FocTier, Programme } from "@/lib/programme";

export default async function ProgrammePage() {
  await requireSession("a");
  const sb = await supabaseServer();
  const [{ data: progs }, { data: comm }, { data: foc }, { data: outlets }, { data: monthly }] = await Promise.all([
    sb.from("consignment_programmes").select("id, code, name, rrp, notes").eq("is_active", true).order("created_at"),
    sb.from("commission_tiers").select("programme_id, from_qty, to_qty, rate").order("from_qty"),
    sb.from("trade_offer_tiers").select("programme_id, min_qty, max_qty, free_packs").order("min_qty"),
    sb.from("organizations").select("id, name, consignment_programme_id").eq("org_type", "retailer"),
    sb.from("v_consignment_monthly").select("*").order("month", { ascending: false }),
  ]);
  const outlet = (id: string) => outlets?.find((o) => o.id === id)?.name ?? "—";
  const c = (comm ?? []) as CommTier[];
  const f = (foc ?? []) as FocTier[];

  return (
    <>
      <PageTitle title="Programme konsainan" sub="Komisen progresif dan trade offer untuk outlet konsainan" />
      {!progs?.length && <Note>Belum ada programme.</Note>}
      {((progs ?? []) as Programme[]).map((p) => (
        <div key={p.id} className="mb-6">
          <h2 className="mb-1 text-base font-semibold">
            {p.name} <span className="text-xs font-normal text-stone-500">{p.code}</span>
          </h2>
          {p.notes && <p className="mb-3 text-sm text-stone-600">{p.notes}</p>}
          <ProgrammeTerms p={p} comm={c.filter((t) => t.programme_id === p.id)} foc={f.filter((t) => t.programme_id === p.id)} />
          <p className="mt-3 text-sm text-stone-600">
            Outlet dalam programme:{" "}
            {outlets?.filter((o) => o.consignment_programme_id === p.id).map((o) => o.name).join(", ") || "tiada"}
          </p>
        </div>
      ))}
      <Card title="Penyata bulanan (laporan jualan yang dah disahkan)">
        <Table head={["Bulan", "Outlet", "Pek dijual", "Jualan kasar", "Komisen", "Percuma", "Pendapatan outlet", "Perlu bayar ke HQ"]} empty={!monthly?.length}>
          {monthly?.map((m) => (
            <tr key={`${m.retailer_id}-${m.month}`}>
              <Td>{new Date(m.month).toLocaleDateString("ms-MY", { month: "short", year: "numeric" })}</Td>
              <Td>{outlet(m.retailer_id)}</Td>
              <Td>{qty(m.packs_sold)}</Td>
              <Td>{rm(m.gross_sales)}</Td>
              <Td>{rm(m.commission)}</Td>
              <Td>{m.free_packs} pek</Td>
              <Td className="font-medium">{rm(m.outlet_earnings)}</Td>
              <Td className="font-semibold">{rm(m.due_to_brand)}</Td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-stone-500">
          Pek percuma dihantar sebagai order FOC berasingan. Komisen dikira pada RRP. Invois konsainan sedia ada belum tolak komisen secara automatik.
        </p>
      </Card>
    </>
  );
}
