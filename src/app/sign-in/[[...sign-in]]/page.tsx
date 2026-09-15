import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import AuthShell from "@/components/ui/AuthShell";
import { Skeleton } from "@/components/ui/LoadingState";

export const metadata: Metadata = {
  title: "Sign in · Shipshape",
};

export default function SignInPage() {
  return (
    <AuthShell
      title={<>Welcome back. Let&rsquo;s keep shipping.</>}
      lead="Your projects, versions and sandbox previews are where you left them."
    >
      <Suspense fallback={<Skeleton className="h-[28rem] w-full max-w-[25rem] rounded-xl" />}>
        <SignIn />
      </Suspense>
    </AuthShell>
  );
}
