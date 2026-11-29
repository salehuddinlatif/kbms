import { redirect } from "next/navigation";
import { cache } from "react";
import { supabaseServer } from "./supabase/server";

export type Role = "owner" | "admin" | "sales_ops" | "inventory" | "finance" | "supplier_user" | "retailer_user";
export const STAFF: Role[] = ["owner", "admin", "sales_ops", "inventory", "finance"];

export type Session = {
  userId: string;
  email: string;
  name: string;
  role: Role;
  orgId: string;
  orgName: string;
  orgType: "brand_owner" | "supplier" | "retailer";
  allowedModels: string[];
};

export const getSession = cache(async (): Promise<Session | null> => {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return null;
  const { data: p } = await sb
    .from("profiles")
    .select("full_name, role, org_id, is_active")
    .eq("id", auth.user.id)
    .maybeSingle();
  if (!p || !p.is_active) return null;
  const { data: o } = await sb
    .from("organizations")
    .select("name, org_type, allowed_models")
    .eq("id", p.org_id)
    .maybeSingle();
  if (!o) return null;
  return {
    userId: auth.user.id,
    email: auth.user.email ?? "",
    name: p.full_name,
    role: p.role,
    orgId: p.org_id,
    orgName: o.name,
    orgType: o.org_type,
    allowedModels: o.allowed_models ?? [],
  };
});

export async function requireSession(area: "a" | "b" | "c", roles?: Role[]): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login?err=" + encodeURIComponent("Account not set up or inactive. Contact the administrator."));
  const home = homeFor(s);
  if (area === "a" && s.orgType !== "brand_owner") redirect(home);
  if (area === "b" && s.orgType !== "supplier") redirect(home);
  if (area === "c" && s.orgType !== "retailer") redirect(home);
  if (roles && !roles.includes(s.role)) redirect(`/${area}?err=` + encodeURIComponent("You do not have access to that page."));
  return s;
}

export function homeFor(s: Session) {
  return s.orgType === "brand_owner" ? "/a" : s.orgType === "supplier" ? "/b" : "/c";
}

export const can = {
  approveOrders: (s: Session) => ["owner", "admin", "sales_ops"].includes(s.role),
  finance: (s: Session) => ["owner", "finance"].includes(s.role),
  setup: (s: Session) => ["owner", "admin"].includes(s.role),
};
