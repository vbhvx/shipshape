# P4: Agents with limits (agent control tower)

Shipshape's app builder extended into a control tower for AI agents: every agent runs inside a sandbox with budgets enforced from outside it, every step is recorded in an append-only log, any run can be killed, replayed and evaluated. It implements blueprint `04-Agents-With-Limits.md` modules **19 Kiln** (sandbox), **37 Proofline** (verification) and **35 Gauge** (evaluation and traces) on top of **38 Shipshape**. Modules 36, 41, 42 and 43 are not started (see [What is not done](#what-is-not-done)).

Guardrails: untrusted code runs only inside the sandbox; no real credentials anywhere (models are Shipshape's deterministic engine or test mocks, "publish" is simulated, spend uses synthetic prices).

## Architecture

```
Console (/control-tower) ─► API (/api/v1/agent-runs, /evals) ─► agent_runs (the queue)
                                                                      │ claim with lease
                                                                      ▼
                                   Worker (npm run agents:worker, or inline in dev)
                                     │ starts the agent program in Kiln
                                     ▼
   Agent process (Kiln sandbox: no network, no secrets) ── JSON lines over stdio ──►  Enforcer (worker side)
                                                                                         │ record → check → reserve → act → record → reply
                       ┌──────────────── model provider ◄─────────────────────────────────┤
                       ├──────────────── tools: kiln.exec, proofline.verify (both run in Kiln), artifact.write, deploy.publish (approval)
                       └──────────────── store: budgets/usage (atomic), append-only hash-chained event log
                                                                                         │
                        SSE stream ◄─ event log ─► replay / crash resume ─► Gauge (traces, evals, compare, metrics)
```

| Piece | Where | What it does |
|---|---|---|
| Kiln | `src/modules/kiln/` | Runs one Node program per sandbox. Drivers: Docker (preferred) and macOS Seatbelt (fallback). No host driver: with neither, it refuses. |
| Enforcer | `src/modules/agents/enforcer.ts` | Per-run proxy for every model call, tool call and attempt. Budgets, kill, permissions, approvals, retries, redaction. |
| Hosts | `src/modules/agents/host.ts`, `runner-source.ts` | Start the agent program in Kiln and speak the stdio protocol. An in-process host exists for repository-owned test agents only; every shipped agent is sandboxed (tested). |
| Store | `src/modules/agents/store/` | Postgres (production) and memory (tests, local dev) behind one contract, tested against both. |
| Worker | `src/modules/agents/worker.ts`, `scripts/agent-worker.ts`, `src/server/agents/runtime.ts` | Claims runs with a lease, heartbeats, resumes crashed runs from the log. |
| Replay | `src/modules/agents/replay.ts`, `recording.ts` | Re-runs an agent against recorded replies; compares decision and result hashes. |
| Proofline | `src/modules/proofline/` | Static checks on the host, then a syntax pass and the generated tests inside Kiln. |
| Gauge | `src/modules/gauge/` | Traces from the log, scorers, eval harness, regression comparison, metrics. |
| First real agent | `src/modules/agents/catalog.ts`, `shipshape-model.ts` | `shipshape-builder` 1.0.0 / 1.1.0: Shipshape's generate → verify → repair loop as a governed agent. |
| API and console | `src/app/api/v1/agent-runs`, `evals`, `control-tower`; `src/app/control-tower`, `src/components/control-tower` | Blueprint §6 endpoints and the console. |

### Decisions

- **The enforcer sits outside the agent process.** Agent programs run inside Kiln and can only write requests to stdout. They hold no provider, no store handle and no credentials. `ctx.budgets` is a copy for planning; the budgets that count live in the database.
- **Reservation, not counting after the fact.** Before any effect, the enforcer reserves its worst case with one conditional `UPDATE … WHERE used + delta <= max AND status = 'RUNNING' AND leaseOwner = $worker`. A model call reserves `bytes(prompt + context) + maxOutputTokens` tokens. Byte-level tokenizers emit at most one token per byte, so this is a true upper bound. Unused tokens and cost are refunded after the call. Usage therefore never exceeds a budget, even under concurrent calls (a `CHECK` constraint backs this up).
- **Kill is a database write.** The same `status = 'RUNNING'` clause makes every later reservation fail as soon as the kill commits, whatever instance the worker is on. The worker notices through an in-process signal (same instance) or a 200 ms poll (other instance), aborts in-flight calls and kills the sandbox.
- **The event log is the source of truth.** It is append-only (a trigger rejects `UPDATE`/`DELETE` except the retention purge), and each event is hash-chained to the previous one. An effect is recorded before it happens, and a reply is delivered only after it is recorded. The agent receives exactly the recorded, redacted reply, which is what lets replay reproduce it.
- **Sandbox technology.** Docker is preferred (`--network none`, read-only root, all capabilities dropped, cgroup memory/CPU/PID limits, rlimits). Docker was not running on the build machine, so macOS Seatbelt is the documented fallback; see [isolation guarantees](#isolation-guarantees-verified-and-not-verified). A hosted microVM sandbox was not evaluated (no external services).
- **The run table is the queue.** Runs are claimed by compare-and-set with a lease, and a crashed worker's run is recovered when its lease expires. The repo's existing rule ("no post-response callbacks for durable work") is respected: the durable path is the worker process; the inline drain in development is a convenience whose strays are recovered by leases.

### Run state machine

`QUEUED → RUNNING → SUCCEEDED | FAILED | KILLED | BUDGET_EXCEEDED` (QUEUED may go straight to KILLED). Terminal states are final: every transition is compare-and-set. `stopReason` records why a run ended: `completed`, `budget:<dimension>`, `kill_switch`, `agent_error`, `sandbox_<outcome>`, `model_provider_unavailable`, `worker_lost_during_effect`, `worker_lost`, `sandbox_unavailable`, `event_log_unavailable`, `provider_usage_violation`.

### Data model

`agent_runs` (budgets and usage as columns; idempotency key unique per owner; lease; result and decision hashes), `agent_run_events` (PK `(runId, seq)`, `prevHash`, `hash`, append-only trigger), `agent_tool_calls`, `agent_artifacts`, `agent_approvals` (one per `(runId, callId)`), `eval_suites`, `eval_cases`, `eval_runs`. Migration: `prisma/migrations/20261209120000_agent_control_tower`. Differences from the blueprint's sketch: budgets are stored as columns (plus `budgetsJson`), so reservations stay one atomic statement; approvals have their own table.

## Requirements and invariants: where each is implemented and tested

| Blueprint item | Implementation | Tests |
|---|---|---|
| FR-1 run with budgets (attempts, wall time, tokens, cost, tool calls, model calls, output size) | `budgets.ts` (validated against a platform ceiling, rejected rather than clamped), `service.ts`, `enforcer.ts` | `agent-enforcer` "agents designed to overspend each budget type" (6 dimensions + wall time ×2), API ceiling validation |
| FR-2 tools and code only in a sandbox with limits | Kiln; `kiln.exec` and `proofline.verify` run in Kiln; agent programs run in Kiln | `kiln-adversarial` (19 tests), `proofline` (9), catalogue test |
| FR-3 every step is an event | `call_received`, `model_call_*`, `tool_call_*`, `approval_*`, `attempt_started`, `budget_exceeded`, `kill_*`, `call_replied`, `run_*` | Hash-chain and gap-free seq under concurrency (store contract), traces (`gauge`) |
| FR-4 kill switch within a stated time | Store CAS + in-process signal + 200 ms poll + sandbox kill | Kill during a model call and during a tool call; kill from "another instance"; kill while queued. Measured: same instance p50 3 ms, other instance p50 114 ms / max 117 ms ([load report](reports/P4_LOAD_REPORT.md)). Stated bound: poll interval (200 ms) plus process teardown. |
| FR-5 replay without model calls | `replay.ts` | Deterministic replay with zero model and tool calls; replay of a budget-stopped run; a nondeterministic agent is detected |
| FR-6 eval harness and version comparison | `gauge/harness.ts`, `scorers.ts`, `suites.ts` | v1.0.0 vs 1.1.0 on the built-in suite: improvements attributed per case, no regressions; a repeat run is identical |
| NFR-1 budgets cannot be bypassed by the agent | Process boundary + store reservation | Agent that edits `ctx.budgets` stays at its budget; 50 parallel calls admit at most the budget |
| NFR-2 worker crash resumes or fails cleanly | Leases, `planResume`, `maxResumes` | Kill-worker drill resumes to the same result hash; a crash during a non-idempotent effect fails with `worker_lost_during_effect` |
| NFR-3 per-run isolation | Per-run Kiln directories, owner-scoped service and API | Cross-run read/list denied in the sandbox; another tenant gets the same 404 for read, kill, approve, replay, SSE |
| INV-1 no run exceeds any budget | Atomic reservation, DB `CHECK` | Store contract (40 concurrent reservations, uneven token sizes) on memory and Postgres; load test: 60 concurrent runs, 0 over budget |
| INV-2 untrusted code only in the sandbox | No host driver; fail-closed selection; production agents are sandboxed programs | Fail-closed unit tests; run with no sandbox fails `sandbox_unavailable` with 0 model calls; catalogue test |
| INV-3 no platform secrets or other runs' data in the sandbox | Env built from an allow-list; credential-shaped values refused; Seatbelt/Docker file rules; redaction before logging | Adversarial suite (env, secret file, checkout, home, `/etc/passwd`, another run's workspace); redaction tests |
| INV-4 after a kill, no further model or tool calls | Reservation requires `RUNNING`; local terminate flag; abort signals | Provider invocation count frozen after kill; no `tool_call_started` after `kill_requested`; load test: 0 provider calls completed after a kill |
| INV-5 every effect has a recorded event; log append-only | Record-before-effect ordering; append-only trigger; hash chain | Trigger rejects UPDATE/DELETE; tamper detection; an unrecordable reply is never delivered and fails the run |
| INV-6 replay gives the same decisions and result (hash-checked) | `decisionsHash` over call kinds, names and request hashes plus `resultHash` | Replay tests above; crash-resume reproduces the reference result hash |
| INV-7 evals comparable and attributed to versions | `casesHash` over cases, seeds, budgets and scorer versions; comparison refuses mismatches | Unit (refuses mismatched hash) and end to end (repeat eval: same per-case scores and result hashes) |
| INV-8 consequential action needs approval where configured | `approvalRequired` per agent; approval bound to `(runId, callId, argsHash)`; decided once | Approve, deny, and prompt-injection tests; the catalogue gates every dangerous tool it allows |

### Failure and security cases (blueprint §9)

| Case | Test |
|---|---|
| Infinite loop | `busy-loop` (CPU spin) and `sleeper` stopped by wall time; `chatty` stopped by call budgets |
| Sandbox escape attempt | `kiln-adversarial.integration.test.ts`, hostile generated tests in `proofline.integration.test.ts` |
| Prompt injection from tool output | `injected` agent: tool output tells it to publish; output is labelled untrusted; the gate holds |
| Worker crash mid-run | Kill-worker drills (resume, and clean failure during a non-idempotent effect) |
| Duplicate run start | Concurrent creates with one Idempotency-Key create one run; a different body with the same key is 409 |
| Model provider outage | Two bounded retries, then `FAILED / model_provider_unavailable`, reservation refunded |
| Cost runaway | Token, cost and call budgets at the proxy |
| Cross-run data access | Sandbox cross-run test; owner-scoped API tests |

## Isolation guarantees: verified and not verified

Docker was **not running** on the build machine (`docker version`: "failed to connect to the docker API at unix:///var/run/docker.sock"). Every sandbox test therefore ran on the **Seatbelt fallback driver** (macOS `sandbox-exec` plus rlimits and a watchdog), on real processes.

**Verified on Seatbelt (macOS, `kiln-adversarial`, `proofline`, `agent-enforcer` suites):**

- Network: no internet (`fetch http://1.1.1.1`), no connection to a service on the host's loopback, no DNS.
- Filesystem writes: nothing outside the sandbox's own workspace (`$TMPDIR`, the parent run directory, `/`).
- Filesystem reads: a secret file in another directory, the platform checkout (`package.json`), the home directory listing and `/etc/passwd` are all unreadable.
- Cross-run: one run cannot read or list another live run's workspace.
- Environment: no platform variables are inherited; credential-shaped names and values are refused before launch.
- Processes: the sandboxed process cannot start subprocesses.
- Time: a CPU spin and an idle process are killed at the wall-time limit; CPU time is capped by `RLIMIT_CPU`.
- Memory: off-heap buffers (RSS watchdog) and V8 heap exhaustion are both stopped.
- Disk: a single oversized file (`RLIMIT_FSIZE`) and many small files (workspace-size watchdog) are both stopped.
- Output flooding is stopped; `kill()` ends a sandbox in under a second; workspaces are deleted when a sandbox ends.
- With no usable driver, Kiln refuses to run anything (unit tests with fake drivers, and a run that fails `sandbox_unavailable`).

**Not verified:**

- **The Docker driver at runtime.** Its arguments (`--network none`, `--read-only`, `--cap-drop=ALL`, no-new-privileges, uid 1000, memory = memory-swap, `--pids-limit`, `--ulimit cpu/fsize/nofile`, single workspace mount, no published ports) are unit-tested. The adversarial suite would run against Docker automatically once the daemon is up and `node:24-alpine` is pulled (`REQUIRE_KILN=1` makes absence a failure), but it has not been run.
- **Kernel-level isolation.** Seatbelt shares the host kernel with no namespaces; a kernel or Seatbelt bug is an escape. `sandbox-exec` is deprecated by Apple (still shipped and functional).
- **File metadata.** Seatbelt allows `stat` everywhere (Node needs it to resolve paths), so existence, size and timestamps of host files are visible; contents are not.
- **CPU share and PID limits on Seatbelt.** Only CPU time is limited (no `--cpus` equivalent). There is no PID limit because process creation is denied outright.
- **Memory spikes.** On Seatbelt, RSS is sampled every 100 ms, so a very fast allocation can briefly exceed the limit before the kill. Docker enforces memory in the cgroup.
- **Linux without Docker.** There is no fallback driver: Kiln refuses to run (fail closed). That is by design, and means no sandbox exists there.
- Side channels (timing, `/dev`, Mach services beyond the one allowed) were not tested.

## Proofline

`verifyInIsolation(files)`:

1. Static, on the host, with nothing executed: path safety (traversal, absolute, reserved names, duplicates), size caps (400 files, 4 MB), required files.
2. Syntax, in Kiln: `JSON.parse` for `.json`, TypeScript's parser (`transpileModule` diagnostics) for `.ts/.tsx/.js/.jsx/.mjs`. The compiler is mounted read-only. The checker runs from a directory with its own `package.json`, so a broken generated `package.json` cannot break the checker.
3. Tests, in Kiln: generated `*.test.mjs` files run with `node:test` in-process (`isolation: 'none'`, because subprocesses are denied).

The verdict lists diagnostics with file and line. A sandbox limit hit, or a missing parser, fails the check (fail closed). It does **not** run `tsc` type checking or `next build`; that would need the app's dependencies inside the sandbox (see below).

## Gauge

- **Traces:** spans per model call, tool call, approval and attempt, derived from the event log (`GET /agent-runs/:id` returns them; the console draws a waterfall).
- **Scorers:** `exact` (canonical JSON), `json_subset` (structural), `test_pass_rate` (from Proofline's verdict), `rubric` (model-graded with a fixed, versioned rubric prompt). The first three are deterministic. Rubric scores are only as good as the grader, and with a real LLM they are not reproducible; tests use a mocked grader.
- **Harness:** one governed run per case, with the case's fixed seed and the suite's budgets. `casesHash` covers cases, seeds, budgets and scorer versions; `compare(a, b)` refuses runs with different hashes and reports per-case improvements and regressions attributed to the two agent versions.
- **Built-in suite `shipshape-repair`:** clean build, JSON trailing comma, TSX syntax error, failing generated test, and an unrepairable config. Measured: v1.0.0 scores 73%, v1.1.0 100%. The change is attributed to the two cases v1.1.0 fixes by passing Proofline's diagnostics to the repair step. Repeat runs are identical.
- **Metrics:** runs by outcome, budget breaches by dimension, kill latency, sandbox spawn time, spend, eval score trend (`GET /api/v1/control-tower/metrics`).

## Shipshape's repair loop as the first agent

`shipshape-builder` runs Shipshape's bounded repair loop under the control tower: attempt N of M (M is the run's attempts budget) → generate or repair through the model → `proofline.verify` in Kiln → stop on the first verified version, and write its manifest as an artifact. If every attempt fails, it reports `passed: false` and returns the caller's `baselineVersion` as the kept last-good version (Shipshape's "keep the last working version" rule). The model is Shipshape's deterministic engine behind the agent model interface (`shipshape-model.ts`), with injectable faults that mirror Shipshape's failure fixtures. The existing Shipshape generation pipeline (`/api/v1/projects/:id/generate`) is unchanged.

## Running it

```bash
npm run db:migrate              # applies the control-tower migration
npm run agents:worker           # durable worker: claims runs, recovers expired leases, purges old runs
npm run dev                     # console at /control-tower (dev also drains the queue inline)
npm run agents:load -- 60 10 10 # load test: runs, workers, kill samples
```

| Variable | Default | Meaning |
|---|---|---|
| `KILN_DRIVER` | `auto` | `docker`, `seatbelt` or `auto` (Docker if reachable, else Seatbelt on macOS, else refuse) |
| `KILN_ROOT` | `$TMPDIR/shipshape-kiln` | Per-run sandbox directories |
| `KILN_DOCKER_IMAGE` | `node:24-alpine` | Image for the Docker driver |
| `KILN_SEATBELT_EXTRA_READ` | – | Extra read-only paths for an unusual Node install (colon-separated) |
| `PROOFLINE_TYPESCRIPT_DIR` | `node_modules/typescript` | TypeScript package mounted read-only for the syntax pass |
| `AGENT_INLINE_WORKER` | on outside production | `1` or `0`: also drain the queue in the API process after responding |
| `AGENT_RETENTION_DAYS` | `30` | Ended runs, events and artifacts older than this are purged by the worker |
| `AGENT_WORKER_IDLE_MS` | `1000` | Worker poll interval when the queue is empty |
| `RATE_LIMIT_AGENT_RUNS_PER_HOUR` | `60` | Per-user run and eval creation limit |

Runbook:

- **Stuck run (RUNNING, nothing happening):** if its worker died, any worker takes it over once the lease (15 s) expires and resumes or fails it; check `run_resumed` / `run_failed` events. To stop it now, use the kill switch. The wall-time budget is the backstop.
- **Sandbox pool exhaustion / host pressure:** each run uses one agent sandbox plus one per tool call that executes code. Lower concurrency by running fewer workers; per-process memory and CPU are capped by Kiln limits. `sandbox_unavailable` failures mean no driver is usable: start Docker, or check `sandbox-exec` on macOS.
- **Cost spike:** budgets cap each run; the metrics view shows spend and budget breaches by dimension.

## Known limits

- Models: the only built-in model is Shipshape's deterministic engine (no API key needed). A real LLM adapter (for example wrapping the existing Gemini provider) is not wired in, and with one, replay still holds (replies are recorded) but evals become only as reproducible as the model.
- Agents must use `ctx.random()` and avoid the clock to be replayable. Replay detects violations; it cannot prevent them.
- The control tower's in-memory store is for tests and local development only; production requires Postgres (enforced).
- Proofline checks syntax and runs generated tests; it does not type-check or build the Next.js app (no dependencies inside the sandbox).
- Approvals are polled (250 ms); waiting for approval counts toward the run's wall-time budget.
- The Docker driver is unverified at runtime on this machine (above).

## What is not done

- **Docker verification:** the adversarial suite has not run under Docker.
- **Modules 36 (orchestration), 41 (factory), 42 (runtime), 43 (collaboration):** not started.
- **Real LLM provider** behind the agent model interface (Gemini adapter): not built.
- **Alerts** (sandbox failures, enforcer errors, cost spikes): the metrics exist; nothing alerts on them.
- **Type-check/build inside Proofline:** not built.
- **Browser end-to-end test against a signed-in session:** the console was checked with Playwright against the production build using recorded API responses from real runs (desktop and phone widths, no page errors). The API flow is covered by handler-level tests with mocked auth. No test signs in through Clerk.
