import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest } from "next/server";
import { bearerToken } from "@/lib/flow/keys";
import { decideRoute, isCrossSiteMutation, isProtectedPath } from "@/lib/flow/rules";

/**
 * Edge rules for the account flow (identity itself is Clerk's):
 *  - state-changing API calls from another origin are refused (cookie calls only; Bearer keys are exempt)
 *  - logged-out visitors on a protected page go to sign-in and come back afterwards
 *  - logged-in visitors on sign-in / sign-up go to the dashboard
 * Onboarding, deactivation and unknown-address rules need the database and live in the (app) layout
 * and the [...rest] catch-all page.
 */

const clerkKeysPresent = () => !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && !!process.env.CLERK_SECRET_KEY;

function csrfBlock(req: NextRequest): NextResponse | null {
  const blocked = isCrossSiteMutation({
    method: req.method,
    origin: req.headers.get("origin"),
    host: req.headers.get("host"),
    hasBearer: !!bearerToken(req.headers.get("authorization")),
  });
  if (blocked && req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { success: false, error: "Cross-site request refused", code: "FORBIDDEN" },
      { status: 403 }
    );
  }
  return null;
}

/** Layouts read the requested path from this header (to build the sign-in return link). */
function withPath(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-pathname", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

// Without Clerk keys nothing can be signed in; protected pages show the sign-in page's setup notice.
function unconfigured(req: NextRequest) {
  const blocked = csrfBlock(req);
  if (blocked) return blocked;
  if (isProtectedPath(req.nextUrl.pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = `?redirect_url=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return withPath(req);
}

const configured = clerkMiddleware(async (auth, req) => {
  const blocked = csrfBlock(req);
  if (blocked) return blocked;

  const { userId } = await auth();
  const decision = decideRoute({
    pathname: req.nextUrl.pathname,
    search: req.nextUrl.search,
    signedIn: !!userId,
  });

  if (decision.type === "sign-in") {
    const url = req.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = `?redirect_url=${encodeURIComponent(decision.returnTo)}`;
    return NextResponse.redirect(url);
  }
  if (decision.type === "redirect") {
    const url = req.nextUrl.clone();
    url.pathname = decision.to;
    url.search = "";
    return NextResponse.redirect(url);
  }
  return withPath(req);
});

export default function proxy(req: NextRequest, event: Parameters<typeof configured>[1]) {
  return clerkKeysPresent() ? configured(req, event) : unconfigured(req);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
