import { redirect } from "next/navigation";
import { getSession, homeFor } from "@/lib/session";

export default async function Home() {
  const s = await getSession();
  if (!s) redirect("/login?err=" + encodeURIComponent("Account not set up or inactive. Contact the administrator."));
  redirect(homeFor(s));
}
