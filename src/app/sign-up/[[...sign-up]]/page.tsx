import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import AuthShell from "@/components/ui/AuthShell";
import { Skeleton } from "@/components/ui/LoadingState";

export const metadata: Metadata = {
  title: "Create account · Shipshape",
};

export default function SignUpPage() {
  return (
    <AuthShell
      title={<>Describe it. We&rsquo;ll build it.</>}
      lead="Create an account to save projects, iterate with the agent and export the full source."
    >
      <Suspense fallback={<Skeleton className="h-[32rem] w-full max-w-[25rem] rounded-xl" />}>
        <SignUp />
      </Suspense>
    </AuthShell>
  );
}
