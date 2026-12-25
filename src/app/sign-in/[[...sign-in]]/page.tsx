import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";
import AuthFrame from "@/components/flow/AuthFrame";

// Clerk's component owns login, verification, OAuth, 2FA and password recovery. After login it returns the
// visitor to the page they first asked for (`redirect_url`), otherwise to the dashboard; the (app) layout
// then sends unfinished accounts to onboarding and offers reactivation for deactivated ones.
export default function SignInPage() {
  return (
    <AuthFrame>
      <Suspense fallback={<div className="h-96 w-96 animate-pulse rounded-2xl bg-zinc-900/50" />}>
        <SignIn fallbackRedirectUrl="/dashboard" signUpUrl="/sign-up" />
      </Suspense>
    </AuthFrame>
  );
}
