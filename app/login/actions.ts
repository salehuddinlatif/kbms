"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

const fail = (msg: string) => redirect("/login?err=" + encodeURIComponent(msg));

// Sign in, then go straight to the user's portal. Redirecting to "/" (which redirects again)
// leaves the client stuck on the login form in Next 16, so resolve the destination here.
export async function login(form: FormData) {
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithPassword({
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
  });
  if (error || !data.user) fail("Wrong email or password.");

  const { data: p } = await sb.from("profiles").select("org_id, is_active").eq("id", data.user!.id).maybeSingle();
  const { data: o } = p?.is_active
    ? await sb.from("organizations").select("org_type").eq("id", p.org_id).maybeSingle()
    : { data: null };
  if (!o) {
    await sb.auth.signOut();
    fail("Account not set up or inactive. Contact the administrator.");
  }
  redirect(o!.org_type === "brand_owner" ? "/a" : o!.org_type === "supplier" ? "/b" : "/c");
}
