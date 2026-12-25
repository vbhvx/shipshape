# User flow

Shipshape keeps **Clerk** as its identity layer (owner decision). Clerk does signup, login, email verification, OAuth, two-factor authentication, password recovery, sessions and password change. Everything else in the account flow is built around it and keyed by the app user (`users.clerkId` = Clerk user id).

## Route map

| Area | Routes | Notes |
|---|---|---|
| Landing | `/` (redirects to `public/landing/index.html`) | Links to Explore, Pricing, Docs, About, Contact, Sign in, Sign up |
| Public pages | `/explore`, `/pricing`, `/about`, `/contact`, `/docs` | `src/app/(public)`. Each ends with a Sign up / Log in call to action. Contact is a `mailto:` form (nothing saved). Plan buttons go to `/sign-up?plan=<id>` |
| Auth (Clerk components) | `/sign-in`, `/sign-up` | Sign-up shows a banner for the chosen plan; after sign-up the user goes to `/onboarding?plan=...`. Shows a setup notice when Clerk keys are missing |
| Onboarding | `/onboarding` | 4 steps: profile, preferences, initial configuration, launch checklist. Saved server-side per step; enforced in order |
| Dashboard | `/dashboard` | Stats, quick actions, Get started checklist, plan usage meters, recent projects and activity |
| Sections | `/applications` (builder), `/projects`, `/workspace/[id]`, `/control-tower`, `/notifications`, `/messages` | Existing builder, preview, versions, diff and export are unchanged |
| Account | `/settings`, `/billing`, `/security`, `/security/account` (Clerk profile), `/help` | |
| Lifecycle | `/reactivate`, deactivate/delete in `/settings` | |
| API | `/api/v1/account/*` (profile, onboarding, api-keys, billing, notifications, support, lifecycle) | Cookie session only. `/api/v1/projects/*` also accepts `Authorization: Bearer shp_...` |

Signed-in pages live in `src/app/(app)` (gate layout) and the ones with the sidebar in `src/app/(app)/(shell)`.

## Rules block

- Logged-out visitor on a protected page: `src/proxy.ts` redirects to `/sign-in?redirect_url=<page>`; Clerk returns them there after login.
- Unfinished onboarding: the `(app)` layout redirects every signed-in page to `/onboarding` (`gateRedirect` in `src/lib/flow/rules.ts`). Finished accounts are kept out of `/onboarding`. Because layouts do not re-run on in-app navigation, the gate applies on every full page load; in-app links are not shown during onboarding.
- Logged-in visitor on `/sign-in` or `/sign-up`: redirected to `/dashboard`.
- Unknown addresses: `src/app/[...rest]/page.tsx` sends logged-in visitors to `/dashboard` and logged-out visitors to `/sign-in`.
- API keys need a verified email: checked against Clerk (`primaryEmailAddress.verification.status`) when creating a key.
- Destructive actions: **typed confirmation** (the word `DELETE` or the account email) instead of a password, because OAuth users have no password.
- Same-origin check: state-changing `/api/*` calls made with cookies from another origin get 403 (`isCrossSiteMutation`); Bearer-key calls are exempt.

## Mapping from the reference flow

| Reference item | Here |
|---|---|
| Sign up, log in, forgot password, verification emails, resend link, OAuth buttons | Clerk (configure providers in the Clerk dashboard) |
| OTP / 2FA (authenticator, emailed code, recovery codes) | Clerk; managed in `/security/account` |
| Change password, sessions list and revoke | Clerk `UserProfile` at `/security/account` |
| Logout | Clerk `UserButton` in the sidebar; returns to `/sign-in` |
| Email verification banner | Shown in the shell when the Clerk primary email is unverified |
| Products / add-ons | Dropped (no add-on concept). Plans differ by usage limits only |
| Files | Dropped (no user file store; generated source is exported per project) |
| Analytics | Existing Control Tower plus usage meters on the dashboard and billing |
| Projects | The user's generated apps (existing feature) |
| Explore | Starter-prompt catalog (`src/lib/flow/catalog.ts`); "Use template" opens the builder with the prompt filled in |
| "Record a deployment" checklist item | Replaced by "Export the source" (there is no deployment record) |
| User Profile page | Folded into `/settings` (name, org, role) plus Clerk for connected accounts |
| Workspace name/region/environment | Stored on the profile as settings; they do not change where builds run |
| Messages | Simulated support inbox (new, reply, close, reopen); nobody answers it |
| Deactivation | Sets `deactivatedAt`, revokes all Clerk sessions (Backend API, when keys exist), API keys stop. Logging in leads to `/reactivate` |
| Deletion | Deletes app data (projects cascade; agent runs, evals, audit rows removed), then the Clerk user via the Backend API when `CLERK_SECRET_KEY` is set. Without keys the identity is left in Clerk and the response says `identityDeleted: false` |

## Plans and limits (simulated billing)

Free ($0), Builder ($19), Team ($49): `src/lib/flow/plans.ts`. They differ by usage limits only (active projects, builds per month, AI requests per month), never by features. Limits are enforced with HTTP 402 `PLAN_LIMIT_REACHED` in project create/duplicate, plan, generate and modify. Builds = generation runs this calendar month (UTC); AI requests = plan/generate/modify requests recorded in the audit log. The check fails open when Postgres is not configured. No money moves: paid plans add a simulated card and invoices are rows; card numbers are validated with Luhn and only brand and last four digits are stored. Choosing a paid plan on the pricing page applies it when onboarding finishes.

## Security notes

- API keys: `shp_` + 24 random bytes, shown once, stored as SHA-256 hash, revocable, max 10 active, last-used tracking. They stop working when the account is deactivated. Keys cannot manage keys, billing or the account (those endpoints require the Clerk cookie session).
- Rate limits: new `account` (30/min) and `sensitive` (10 per 10 min: keys, billing, deactivate/delete) policies reuse the existing limiter (Postgres-backed when `DATABASE_URL` is set, in-process otherwise). Clerk rate-limits its own auth endpoints.
- No user enumeration or password handling in this app: Clerk owns login and recovery.
- No real email is sent by this app; verification and recovery emails come from Clerk.

## Schema (additive migration `20261225100000_account_flow`)

New tables: `account_profiles`, `api_keys`, `subscriptions`, `payment_cards`, `invoices`, `notifications`, `support_threads`, `support_messages` (all cascade on user delete). Existing tables are untouched. The account area needs Postgres (`DATABASE_URL`); with the local JSON store the gate steps aside and the shell shows a notice.

## Running the tests

```
npm run typecheck && npm run lint
npx vitest run tests/unit                      # includes account-flow.test.ts (plans, rules, keys, schemas)

# integration (throwaway local Postgres only; never point these at a real database)
createdb shipshape_flow_scratch
U=postgresql://localhost/shipshape_flow_scratch
DIRECT_URL=$U DATABASE_URL=$U npx prisma migrate deploy
TEST_DATABASE_URL=$U DATABASE_URL= npx vitest run tests/integration/account-flow.integration.test.ts
dropdb shipshape_flow_scratch
```

Tests never call the AI provider, the sandbox or Clerk. The Clerk-dependent paths (login return, 2FA, OAuth, Clerk user deletion, email verification check) are not covered by automated tests.

## Known limitations

- Clerk keys are required to sign in at all; without them protected pages redirect to `/sign-in`, which shows a setup notice.
- Onboarding/deactivation gating runs in the `(app)` layout (full page loads), not in the edge proxy, because it needs the database.
- Legacy pages (`/applications`, `/projects`, `/workspace`, `/control-tower`) keep their own headers; the sidebar shell wraps only the new pages.
