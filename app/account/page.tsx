import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession, homeFor } from "@/lib/session";
import { Flash } from "@/components/flash";
import { Button, Card, Field, inputCls, PageTitle } from "@/components/ui";
import { changePassword } from "./actions";

export default async function Account() {
  const s = await getSession();
  if (!s) redirect("/login");
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Link href={homeFor(s)} className="text-sm text-[var(--brand)]">← Back</Link>
      <div className="mt-4"><PageTitle title="My account" sub={`${s.name} · ${s.email} · ${s.orgName}`} /></div>
      <Suspense><Flash /></Suspense>
      <Card title="Change password">
        <form action={changePassword} className="space-y-3">
          <Field label="New password"><input name="password" type="password" minLength={10} required className={inputCls} autoComplete="new-password" /></Field>
          <Field label="Repeat new password"><input name="password2" type="password" minLength={10} required className={inputCls} autoComplete="new-password" /></Field>
          <Button>Update password</Button>
        </form>
      </Card>
    </main>
  );
}
