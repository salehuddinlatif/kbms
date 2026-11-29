import { Suspense } from "react";
import { login } from "./actions";
import { Flash } from "@/components/flash";
import { brand } from "@/lib/format";
import { inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export default function LoginPage() {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-[var(--brand)] text-lg font-bold text-white">
            {brand.name.slice(0, 1)}
          </div>
          <h1 className="text-lg font-semibold">{brand.name}</h1>
          <p className="text-sm text-stone-500">Sign in to continue</p>
        </div>
        <Suspense><Flash /></Suspense>
        <form action={login} className="space-y-3 rounded-xl border border-stone-200 bg-white p-5">
          <input name="email" type="email" required placeholder="Email" autoComplete="email" className={inputCls} />
          <input name="password" type="password" required placeholder="Password" autoComplete="current-password" className={inputCls} />
          <SubmitButton pendingText="Signing in…" className="w-full rounded-lg bg-[var(--brand)] py-2.5 text-sm font-medium text-white">Sign in</SubmitButton>
        </form>
      </div>
    </main>
  );
}
