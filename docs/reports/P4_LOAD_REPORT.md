# P4 control tower: concurrent-run load test

Blueprint §11 asks for a measured load test of concurrent runs. Produced by `npm run agents:load -- 60 10 10` (`scripts/agents-load.ts`) on 2026-12-09.

**Setup:** darwin arm64 10 cpus; Kiln driver `seatbelt` (Docker daemon was not running); store `postgres` (local throwaway PostgreSQL 16); model mocked (20 ms latency, 5 s for the kill drills). Each agent loops on model calls until its `maxModelCalls = 8` budget stops it.

| Measure | Result |
|---|---|
| Concurrent runs / workers | 60 / 10 |
| Wall time for all runs | 3172 ms |
| Outcomes | BUDGET_EXCEEDED: 60 |
| Runs over any budget | **0** |
| Model calls admitted | 480 (= runs x 8) |
| Run duration p50 / p95 / max | 322 / 361 / 365 ms |
| Sandbox spawn p50 / p95 / max | 2 / 6 / 6 ms (workspace prepared and sandboxed process spawned; excludes Node start-up inside the sandbox) |
| Kill latency, same instance p50 / max | 3 / 4 ms (10 kills during a model call) |
| Kill latency, other instance p50 / max | 114 / 117 ms (kill row committed by another instance → worker finished; bounded by the 200 ms poll) |
| Provider calls that completed after a kill | **0** |

What this does not show: behaviour under Docker (not running here), with a real LLM's latency distribution, or with more workers than CPU cores. The stated kill bound is the poll interval (200 ms) plus process teardown.

```json
{
  "at": "2026-12-09T06:17:04.828Z",
  "host": "darwin arm64 10 cpus",
  "driver": "seatbelt",
  "store": "postgres",
  "concurrentRuns": {
    "runs": 60,
    "workers": 10,
    "wallMs": 3172,
    "statuses": {
      "BUDGET_EXCEEDED": 60
    },
    "runDurationMs": {
      "p50": 322,
      "p95": 361,
      "max": 365
    },
    "overBudgetRuns": 0,
    "modelCalls": 480
  },
  "sandboxStartMs": {
    "p50": 2,
    "p95": 6,
    "max": 6,
    "meaning": "workspace prepared and sandboxed process spawned; excludes Node start-up inside the sandbox"
  },
  "killLatencyMs": {
    "samples": 10,
    "p50": 3,
    "p95": 4,
    "max": 4,
    "meaning": "kill via the service on the same instance \u2192 worker finished (agent process stopped, run finalized)"
  },
  "crossInstanceKillLatencyMs": {
    "samples": 10,
    "p50": 114,
    "p95": 117,
    "max": 117,
    "meaning": "kill row committed by another instance \u2192 worker finished; bounded by the 200 ms poll"
  },
  "providerCallsAfterKill": 0
}
```
