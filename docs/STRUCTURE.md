# Structure record

Shipshape against the App Structure Standard (`Ideas/Docs/App_Structure_Standard.md`). Archetype **B, developer platform with a console**: the app builder (P4 module 38) plus the agent control tower (P4 modules 19 Kiln, 37 Proofline, 35 Gauge).

This record describes the `p4-agents` branch. Statuses: **Build** (implemented), **Adapt** (reduced or different form, reason given), **N/A** (does not apply, reason given), **Gap** (should exist for this archetype and does not yet; not claimed anywhere).

| # | Section | Status | Notes or reason |
|---|---|---|---|
| 1 | Landing | Build | `public/landing/index.html`, served at `/`: hero, features, sandbox section, FAQ, CTAs to `/projects` and `/sign-in`. |
| 2 | Explore | Gap | No public demo gallery; a signed-out visitor can read the landing page only. |
| 2 | Pricing | Adapt | Landing FAQ ("What does it cost?") instead of a pricing page. Control-tower spend is simulated pricing, labelled as such in the console. |
| 2 | About | Gap | |
| 2 | Contact | Gap | |
| 2 | Documentation | Adapt | Repository docs (`README.md`, `docs/`), not an in-app `/docs` route. P4: `docs/P4_AGENTS_WITH_LIMITS.md`. |
| 3 | Sign up / Log in | Build | Clerk components at `/sign-up` and `/sign-in`. |
| 4 | Email verification | Adapt | Delegated to Clerk. Shipshape requires a verified primary email before provisioning a user (`src/lib/auth/session.ts`). |
| 4 | OTP | Adapt | Available through Clerk's second-factor settings; not used for in-app sensitive actions. |
| 4 | OAuth | Adapt | Clerk social connections. Accounts are never linked by email alone. |
| 4 | Password recovery | Adapt | Clerk's hosted flow. |
| 5 | Onboarding | Gap | No first-run guide. The control tower pre-fills an example input per agent and seeds a built-in eval suite on first visit. |
| 6 | Main workspace | Build | `/workspace/[projectId]` (app builder) and `/control-tower` (agents: start runs with budgets, watch live, kill, approve, replay). |
| 7 | Dashboard | Build | `/projects` for projects; the control tower runs list for agent runs. |
| 7 | Explore / Discover | N/A | Single-user developer tool; there is nothing of other users to discover. |
| 7 | Products / Services | N/A | Not a catalogue product. |
| 7 | Projects / Workspace | Build | Projects with versions, diffs, export; agent runs with budgets, event log, trace and artifacts. All owner-scoped. |
| 7 | Analytics / Reports | Build | Control tower metrics: runs by outcome, budget breaches, kill latency, sandbox start time, spend, eval score trend (each metric states what it measures). |
| 7 | Notifications | Gap | Pending tool approvals surface on the run page only; no notification list. |
| 7 | Messages / Inbox | N/A | Users do not message each other. |
| 7 | User profile | Adapt | Clerk `UserButton` profile management. |
| 8 | Settings | Gap | |
| 8 | Billing / Subscription | N/A | Free portfolio demo; nothing is charged. Agent spend uses synthetic prices for budget enforcement only. |
| 8 | Security settings | Adapt | Clerk's account security (sessions, factors) through `UserButton`. |
| 8 | Help and support | Adapt | Landing FAQ and repository docs. |
| 9 | Logout | Build | Clerk `UserButton` sign-out. |
| 9 | Deactivation | Gap | |
| 9 | Deletion | Gap | Agent runs are purged after `AGENT_RETENTION_DAYS` (default 30) by the worker; account deletion with export is not built. |

## Control tower routes (P4)

| Route | Purpose |
|---|---|
| `/control-tower` | Console: Runs, Evaluations, Metrics |
| `POST/GET /api/v1/agent-runs` | Create (budgets, Idempotency-Key) / list runs and the agent catalogue |
| `GET /api/v1/agent-runs/:id` | Run, event log, approvals, tool calls, artifacts, trace |
| `GET /api/v1/agent-runs/:id/events` | Live event stream (SSE, `Last-Event-ID`) |
| `POST /api/v1/agent-runs/:id/kill` | Kill switch |
| `POST /api/v1/agent-runs/:id/approve` | Approve or deny a gated tool call |
| `POST /api/v1/agent-runs/:id/replay` | Replay from the log with a determinism check |
| `GET /api/v1/evals`, `POST /api/v1/evals/run`, `GET /api/v1/evals/:id`, `GET /api/v1/evals/compare?a&b` | Eval suites, runs and regression comparison |
| `GET /api/v1/control-tower/metrics` | Console metrics |
