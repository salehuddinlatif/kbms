"use client";
import { useSearchParams } from "next/navigation";

export function Flash() {
  const sp = useSearchParams();
  const msg = sp.get("msg");
  const err = sp.get("err");
  if (!msg && !err) return null;
  return (
    <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${err ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
      {err ?? msg}
    </div>
  );
}
