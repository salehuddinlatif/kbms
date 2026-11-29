import { supabaseServer } from "@/lib/supabase/server";
import { requireSession } from "@/lib/session";
import { Card, Note, PageTitle, Stat } from "@/components/ui";
import { ProgrammeTerms } from "@/components/programme";
import { qty, rm } from "@/lib/format";
import { commission, freePacks, nextFocTier, type CommTier, type FocTier, type Programme } from "@/lib/programme";

export default async function RetailerProgramme() {
  await requireSession("c");
  const sb = await supabaseServer();
  const [{ data: progs }, { data: comm }, { data: foc }, { data: monthly }] = await Promise.all([
    sb.from("consignment_programmes").select("id, code, name, rrp, notes"),
    sb.from("commission_tiers").select("programme_id, from_qty, to_qty, rate").order("from_qty"),
    sb.from("trade_offer_tiers").select("programme_id, min_qty, max_qty, free_packs").order("min_qty"),
    sb.from("v_consignment_monthly").select("*").order("month", { ascending: false }),
  ]);
  const p = ((progs ?? []) as Programme[])[0];
  if (!p) {
    return (
      <>
        <PageTitle title="Programme" />
        <Note>Kedai anda belum disertakan dalam mana-mana programme konsainan.</Note>
      </>
    );
  }
  const c = (comm ?? []) as CommTier[];
  const f = (foc ?? []) as FocTier[];
  const thisMonth = new Date().toISOString().slice(0, 7);
  const sold = Number(monthly?.find((m) => String(m.month).startsWith(thisMonth))?.packs_sold ?? 0);
  const next = nextFocTier(f, sold);
  const earn = commission(c, sold, Number(p.rrp)) + freePacks(f, sold) * Number(p.rrp);

  return (
    <>
      <PageTitle title={p.name} sub={p.notes ?? undefined} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Pek dijual bulan ini (disahkan)" value={qty(sold)} />
        <Stat label="Anggaran pendapatan bulan ini" value={rm(earn)} />
        <Stat label="Trade offer seterusnya" value={next ? `${qty(next.min_qty - sold)} pek lagi → ${next.free_packs} percuma` : "Tahap tertinggi"} />
      </div>
      <ProgrammeTerms p={p} comm={c} foc={f} />
      <Card title="Cara kira" className="mt-4">
        <p className="text-sm text-stone-600">
          Hanya laporan jualan yang telah disahkan oleh HQ dikira. Komisen bertingkat ikut julat pek, dan pek percuma diberi ikut tahap jualan bulanan.
        </p>
      </Card>
    </>
  );
}
