import { SignOutButton, UserProfile } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import { LogOut } from "lucide-react";
import AppHeader, { AppFooter } from "@/components/ui/AppHeader";
import { buttonClasses } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/LoadingState";

export const metadata: Metadata = {
  title: "Settings · Shipshape",
};

// Layout-only tweaks; colours and type come from the app-wide Clerk theme.
const profileAppearance = {
  elements: {
    rootBox: "w-full",
    cardBox: "w-full max-w-none shadow-md border border-line rounded-xl",
  },
};

export default function SettingsPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader
        cta={
          <SignOutButton redirectUrl="/">
            <button type="button" className={buttonClasses({ variant: "secondary", size: "sm" })}>
              <LogOut className="size-4" aria-hidden="true" />
              Sign out
            </button>
          </SignOutButton>
        }
      />

      <main className="flex-1 w-full">
        <section className="relative overflow-hidden border-b border-line">
          <div className="bg-disco absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent)]" aria-hidden="true" />
          <div className="relative mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 pt-12 pb-10 sm:pt-16">
            <p className="text-label font-semibold uppercase tracking-[0.14em] text-primary-ink animate-fade-up">Account</p>
            <h1 className="mt-3 font-display text-display-xl font-bold tracking-tight animate-fade-up [animation-delay:60ms]">
              Settings
            </h1>
            <p className="mt-3 max-w-xl text-body-lg text-ink-2 animate-fade-up [animation-delay:120ms]">
              Your profile, email addresses, connected accounts, password and active sessions.
            </p>
          </div>
        </section>

        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10 animate-fade-up [animation-delay:160ms]">
          <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-xl" />}>
            <UserProfile path="/settings" routing="path" appearance={profileAppearance} />
          </Suspense>
        </div>
      </main>

      <AppFooter />
    </div>
  );
}
