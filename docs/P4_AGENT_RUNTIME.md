# P4 agent runtime: Nucleus, Weave, Guild, Anvil

Four modules layered on the P4 control tower (`src/modules/agents`, Kiln, Gauge). They reuse its budget model (`Budgets`, `Usage`, ceilings), canonical hashing, secret redaction and the `AgentModelProvider` contract. Build order: Nucleus, Weave, Guild, Anvil. Each section below was written before its code.

Shared rule: nothing an agent does reaches a model or a tool except through a gateway that checks permissions and reserves budget first. Agents never get a provider, a clock or another agent's memory.

## 33.4 Nucleus: managed agent processes

**Problem.** Agents need to be run as managed units: started, scheduled, limited, inspected and stopped, each with its own memory and its own permissions.

**Model.** An *agent spec* (name, version, `run(ctx)` function, capabilities, budgets, memory quota). A *process* is one run of a spec. States: `PENDING -> RUNNING -> SUCCEEDED | FAILED | KILLED | BUDGET_EXCEEDED | TIMED_OUT`; `PENDING -> KILLED` is allowed; terminal states are final.

**Scheduling.** A priority queue with a concurrency cap; one-shot delayed starts (`runAt`) and recurring schedules (`everyMs`, `maxRuns`). Driven by an injected clock and `tick()`, so tests need no sleeping; `start()` wires a real timer.

**Memory.** Per-agent key/value store keyed by agent name, surviving across that agent's processes. Quotas on key count and bytes. An agent can only reach its own namespace (the context exposes no namespace argument). Values are JSON, redacted of credentials before they are stored.

**Permissions.** A capability allowlist: `model`, `tool:<name>`, `memory:read`, `memory:write`. Anything else is refused with `CAPABILITY_DENIED` and logged. Default is nothing allowed.

**Budgets.** Reuses `Budgets` (model calls, tool calls, tokens, spend, output bytes, wall time). Checked before each effect; the call that would cross a limit is refused and the process ends `BUDGET_EXCEEDED`. Wall time is an abort signal.

**Invariants.** N-1 no effect without capability and budget reservation. N-2 usage never exceeds a budget. N-3 after kill or timeout no further model or tool call is performed. N-4 memory is isolated per agent name. N-5 terminal states are final. N-6 every effect has an event; events are append-only and redacted.

**Failure cases tested.** Denied capability, each budget dimension, kill while pending and while running, wall timeout, agent throws, memory quota, cross-agent memory access, concurrency cap, schedule `maxRuns`.

**Known limits.** Agents are in-process async functions, not OS processes: a synchronous infinite loop cannot be preempted (wall time is cooperative at gateway calls and via `signal`). Untrusted code must still go through Kiln. State is in memory only.

## 33.5 Weave: workflows with human approval gates

**Problem.** Some steps must not proceed without a person. A workflow mixes automated steps (usually an agent run through Nucleus) with approval gates that pause it, and must survive being paused for a long time.

**Model.** A *definition* is an ordered list of steps with unique ids: `agent` (runs a Nucleus agent spec, input derived from workflow input and earlier outputs), `task` (a plain function), `approval` (a gate with an approver role list, a prompt built from earlier outputs and a timeout with `onTimeout: reject | approve`). A *run* is plain JSON data (`snapshot()` / `restore()`), so it can be stored and resumed by another engine instance given the same definition.

**States.** Run: `RUNNING -> WAITING_APPROVAL -> RUNNING -> SUCCEEDED`, or `FAILED`, `REJECTED`, `TIMED_OUT`, `CANCELLED`. Step: `PENDING | RUNNING | WAITING | DONE | FAILED | SKIPPED`. Terminal run states are final.

**Gates.** `approve(runId, stepId, by)` and `reject(runId, stepId, by, reason)` are accepted only while that gate is the waiting step and the caller is in the gate's allowed approvers (if set). A decision is recorded once; a second decision is refused. Timeouts are evaluated on `tick()` against an injected clock. A rejection ends the run `REJECTED` and no later step runs.

**Invariants.** W-1 steps run in order and a step after a gate never starts before approval. W-2 each gate has exactly one decision. W-3 a restored run continues from its recorded step and does not re-run completed steps. W-4 history is append-only. W-5 a cancelled or terminal run ignores late decisions.

**Failure cases tested.** Reject, timeout (both policies), unauthorised approver, double decision, wrong step id, agent step budget failure ends the run `FAILED` with the cause, cancel while waiting and while an agent step runs, snapshot/restore across engines, version mismatch.

**Known limits.** Definitions are code, not stored; restore needs the same definition by name and version. Approver identity is a string supplied by the caller (authentication is the API layer's job). No parallel branches.

## 33.6 Guild: cooperating specialist agents

**Problem.** One agent doing everything is hard to limit. A guild splits work among specialists (planner, builder, reviewer) that can only do what their role allows and can only cooperate through a shared record.

**Model.** A *guild* has *members* (each a role name plus an `act(view)` function returning one action) and *rules*. A run loops: pick the next speaker, show it a read-only view (transcript, workspace listing, remaining limits), receive one action, validate it, append a turn to the shared transcript, check termination.

**Actions.** `say` (message, optional `to`), `write` (path, content: changes the shared workspace), `approve`, `request_changes` (notes), `finish` (with summary). Each role lists the actions it may take (planner: say/finish; builder: say/write; reviewer: say/approve/request_changes). An action outside the role is refused, recorded as a refused turn, and counts a violation. A write is also refused for an unsafe path (absolute, `..`, hidden), an oversize file or too many files.

**Turn order.** Rules give a `sequence` (default round-robin over the members); a `say` or `write` with `to` hands the next turn to that member if it exists.

**Limits and termination.** `maxTurns` (all members), `maxTurnsPerRole`, `maxViolations`, a shared model budget (calls and tokens) metered through one gateway, and `maxStalledTurns` (no new write, approval or distinct message). A run ends with a reason: `approved` (reviewer approved and the rules' `requireApproval` holds), `finished`, `max_turns`, `role_turn_limit`, `violations`, `stalled`, `budget`, `member_error`, `custom` (a predicate over the transcript), `aborted`.

**Invariants.** G-1 every turn, accepted or refused, is in the transcript in order, and members cannot edit it. G-2 an action outside the role's permissions never changes the workspace. G-3 turn and model limits are never exceeded. G-4 the guild always terminates with a reason. G-5 a member that throws ends the run with `member_error`; it does not crash the host. G-6 `approve` is refused while the workspace is empty, and a `finish` under `requireApproval` is refused unless the current workspace version was approved.

**Failure cases tested.** Each limit, role violation, unsafe write path, a looping pair of members, a throwing member, approve on an empty workspace, finish without approval, abort signal, custom termination, model budget exhaustion.

**Known limits.** Turn-taking is sequential. Members are functions; Guild does not itself prevent a member from doing out-of-band work, so members should only use the supplied view and model gateway (members that need isolation run through Nucleus). Message quality is up to the model.

## 33.7 Anvil: requirements in, app out

**Problem.** A user describes an app; a guild of agents should produce a small working app from it, within hard limits, with no network and no key required.

**Model.** `buildApp({ requirements, model?, outDir? })` assembles a Guild of three members and runs it. The members share only the Guild transcript and workspace:

- *planner* (say, finish): asks the model for a plan (title, features with ids, file list) and posts it as a `PLAN:` message. On later turns it posts a short revision note.
- *builder* (say, write): reads the latest plan and any change request from the transcript, asks the model for the files, then writes them one per turn (using `to` to keep the turn).
- *reviewer* (say, approve, request_changes): runs static checks on the workspace itself, then asks the model for a verdict. Static findings always win: the reviewer cannot approve past them.

**Output.** A static web app (HTML, CSS, JS, README) with no external requests, one `data-feature` marker per planned feature.

**Static checks.** `index.html` exists; every local script and stylesheet it references exists; no `http(s)` sources, `eval`, `new Function`, `document.write` or inline event handlers; JS files compile (parsed, never executed); every planned feature id appears as `data-feature`.

**Models.** `selectModel(env)`: if `ANTHROPIC_API_KEY` is set, `AnthropicModelProvider` (model `claude-sonnet-5-5`, Messages API over `fetch`); otherwise `StubModelProvider`, a deterministic offline model that maps requirement keywords to feature templates. The key is read once from the environment, sent only as a request header, and never logged, stored in the transcript or passed to members. Prices for budgeting are estimates.

**Limits.** Guild rules: 24 turns, per-role turn limits, 3 violations, stalled detection, 12 model calls, 150k tokens, at most 12 files of 100 kB. Requirements are 1 to 4000 characters. Writing to disk only happens through the safe-path check and refuses a non-empty directory unless `overwrite` is set.

**Invariants.** A-1 offline by default: no network without the key. A-2 an app that fails a static check is never reported approved. A-3 same requirements with the stub give byte-identical output. A-4 no file escapes the output directory. A-5 the key never appears in results, transcript or errors.

**Failure cases tested.** Empty/oversize requirements, unmatched requirements, a model that omits a feature (revision loop fixes it), a model that never fixes it (ends without approval, `approved: false`), a model returning garbage, an unsafe file path from the model, model budget exhaustion, provider errors (429, 500, network) mapped to unavailable, key never leaked, output dir not empty.

**Known limits.** The stub covers a handful of feature kinds and is a template engine, not a model. Generated apps are verified statically, not run in a browser. Real-model output quality and cost are untested here: the Anthropic path is tested with a mocked `fetch` only.
