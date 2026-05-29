import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";
import AuthFrame from "@/components/flow/AuthFrame";
import { isPlanId, PLANS, formatPrice } from "@/lib/flow/plans";

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const { plan } = await searchParams;
  const chosen = isPlanId(plan) ? PLANS[plan] : null;
  const banner = chosen ? (
    <div role="status" className="max-w-sm rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-200">
      You picked the <strong>{chosen.name}</strong> plan ({formatPrice(chosen.priceCents)}/month, simulated). It is applied when you finish onboarding.
    </div>
  ) : null;

  return (
    <AuthFrame banner={banner}>
      <Suspense fallback={<div className="h-96 w-96 animate-pulse rounded-2xl bg-zinc-900/50" />}>
        <SignUp
          signInUrl="/sign-in"
          fallbackRedirectUrl={chosen ? `/onboarding?plan=${chosen.id}` : "/onboarding"}
        />
      </Suspense>
    </AuthFrame>
  );
}
