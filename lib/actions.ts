import "server-only";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

/** Turn a Postgres / Supabase error into a short message for the user. */
export function cleanError(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  return m.replace(/^KBMS:\s*/, "").slice(0, 300);
}

/** Redirect back with a flash message (?msg= or ?err=). */
export function back(path: string, opts: { msg?: string; err?: string }): never {
  revalidatePath(path.split("?")[0]);
  const q = new URLSearchParams();
  if (opts.msg) q.set("msg", opts.msg);
  if (opts.err) q.set("err", opts.err);
  const sep = path.includes("?") ? "&" : "?";
  redirect(path + (q.toString() ? sep + q.toString() : ""));
}

export const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
export const num = (f: FormData, k: string) => {
  const v = str(f, k);
  return v === "" ? 0 : Number(v);
};
