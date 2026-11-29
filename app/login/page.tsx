import { Suspense } from "react";
import { login } from "./actions";
import { Flash } from "@/components/flash";
import { brand } from "@/lib/format";
import { BrandLogo } from "@/components/brand-logo";
import { inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";

export default function LoginPage() {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mb-3 flex justify-center"><BrandLogo className="h-16" /></div>
          {brand.tagline && <p className="text-sm font-medium text-[var(--brand)]">{brand.tagline}</p>}
          <p className="text-sm text-stone-500">Sign in to continue</p>
        </div>
        <Suspense><Flash /></Suspense>
        <form action={login} className="space-y-3 rounded-xl border-t-4 border-[var(--accent)] bg-white p-5 shadow-sm">
          <input name="email" type="email" required placeholder="Email" autoComplete="email" className={inputCls} />
          <input name="password" type="password" required placeholder="Password" autoComplete="current-password" className={inputCls} />
          <SubmitButton pendingText="Signing in…" className="w-full rounded-lg bg-[var(--brand)] py-2.5 text-sm font-medium text-white">Sign in</SubmitButton>
        </form>
      </div>
    </main>
  );
}
