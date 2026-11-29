export type Programme = { id: string; code: string; name: string; rrp: number; notes: string | null };
export type CommTier = { programme_id: string; from_qty: number; to_qty: number | null; rate: number };
export type FocTier = { programme_id: string; min_qty: number; max_qty: number | null; free_packs: number };

// Same rules as SQL programme_commission / programme_free_packs (marginal commission, highest FOC tier reached).
export function commission(tiers: CommTier[], packs: number, price: number) {
  return tiers.reduce((sum, t) => {
    if (packs < t.from_qty) return sum;
    const top = Math.min(packs, t.to_qty ?? packs);
    return sum + Math.max(0, top - (t.from_qty - 1)) * price * Number(t.rate);
  }, 0);
}

export function freePacks(tiers: FocTier[], packs: number) {
  return [...tiers].sort((a, b) => b.min_qty - a.min_qty).find((t) => packs >= t.min_qty)?.free_packs ?? 0;
}

export function nextFocTier(tiers: FocTier[], packs: number) {
  return [...tiers].sort((a, b) => a.min_qty - b.min_qty).find((t) => packs < t.min_qty);
}
