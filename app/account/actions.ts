"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

export async function changePassword(form: FormData) {
  const p = String(form.get("password") ?? "");
  if (p.length < 10) redirect("/account?err=" + encodeURIComponent("Use at least 10 characters."));
  if (p !== String(form.get("password2") ?? "")) redirect("/account?err=" + encodeURIComponent("Passwords do not match."));
  const sb = await supabaseServer();
  const { error } = await sb.auth.updateUser({ password: p });
  if (error) redirect("/account?err=" + encodeURIComponent(error.message));
  redirect("/account?msg=" + encodeURIComponent("Password updated."));
}
