import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Pages that make no sense signed out. API routes enforce auth themselves
// (see src/lib/auth/session.ts), so they are not listed here.
const isProtectedPage = createRouteMatcher(["/settings(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isProtectedPage(req)) await auth.protect();
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
