import { Card, Table, Td } from "@/components/ui";
import { qty, rm } from "@/lib/format";
import { commission, freePacks, type CommTier, type FocTier, type Programme } from "@/lib/programme";

const range = (a: number, b: number | null) => (b == null ? `${qty(a)}+` : `${qty(a)} – ${qty(b)}`);

export function ProgrammeTerms({ p, comm, foc }: { p: Programme; comm: CommTier[]; foc: FocTier[] }) {
  const examples = [...new Set([...foc.map((t) => t.min_qty), ...comm.map((t) => t.to_qty ?? t.from_qty)])].sort((a, b) => a - b);
  const price = Number(p.rrp);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Komisen progresif">
        <Table head={["Pek sebulan", "Komisen"]}>
          {comm.map((t) => (
            <tr key={t.from_qty}>
              <Td>{range(t.from_qty, t.to_qty)}</Td>
              <Td className="font-medium">{Math.round(Number(t.rate) * 100)}%</Td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-stone-500">Bertingkat: setiap julat dikira pada kadarnya sendiri.</p>
      </Card>
      <Card title="Trade offer bulanan">
        <Table head={["Pek sebulan", "Percuma"]}>
          {foc.map((t) => (
            <tr key={t.min_qty}>
              <Td>{range(t.min_qty, t.max_qty)}</Td>
              <Td className="font-medium">{t.free_packs} pek</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title={`Potensi pendapatan outlet (RRP ${rm(price)})`}>
        <Table head={["Pek", "Komisen", "Percuma", "Jumlah"]}>
          {examples.map((n) => {
            const c = commission(comm, n, price);
            const f = freePacks(foc, n);
            return (
              <tr key={n}>
                <Td>{qty(n)}</Td>
                <Td>{rm(c)}</Td>
                <Td>{f} pek</Td>
                <Td className="font-semibold">{rm(c + f * price)}</Td>
              </tr>
            );
          })}
        </Table>
        <p className="mt-2 text-xs text-stone-500">Termasuk komisen dan jualan semua pek percuma pada {rm(price)}/pek.</p>
      </Card>
    </div>
  );
}
