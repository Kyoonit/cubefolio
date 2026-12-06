# Session: a game of Minecraft driven by the engine

This folder launches the game with the capture agent, performs the MAP protocol handshake
(`docs/AGENT_PROTOCOL.md`), waits for the studio world, watches the agent and stops the game (wave
02). Since wave 03, it also has the game's elements listed, sends the render jobs, checks each image
received and keeps the `session.json` manifest of a render session, resumption included.

| File | Role |
|---|---|
| `types.ts` | Frozen types: `RenderSession`, `SessionLauncher`, `SessionError`... |
| `agentLink.ts` | One connection: bounded UTF-8 lines, decoding, non-fatal `error` reply to rejected lines, silence watching |
| `agentServer.ts` | TCP server on `127.0.0.1` (random port), 32-byte token, version negotiation; a connection that is not the agent is closed and listening continues |
| `renderSession.ts` | `createRenderSession(...)`: full life cycle, log `<session folder>/session.log` |
| `timeouts.ts` | Default timeouts |
| `renderPlan.ts` | Plan of a session: filter, order and numbering of the jobs, name collisions, settings brought down to what the agent can do, `render` message of a job |
| `sessionStore.ts` | Atomic reading and writing of `session.json`, statistics, periodic writer |
| `qualityChecks.ts` | Checks of each image received (package G, wave 03) |
| `renderRun.ts` | `runRender(deps, options)`: a complete render session, retries and resumption |
| `testing/` | Fake agent and fake game, **reserved for tests** (I-1): never imported by production code nor exported by `src/index.ts` |

## Life cycle

```text
created → launching → handshake → studio → ready → stopping → stopped
                  └──────────┴────────┴───────┴──→ failed
```

1. `launching`: server listening, `launcher.start({ port, token, session, outDir })`.
2. `handshake`: waiting for a valid `hello`. A connection that is not the session's agent (wrong
   token, first message other than `hello`, first line rejected, nothing within 10 s) receives a
   fatal `error` (`invalid_token` or `protocol_violation`) when possible, then it is closed; listening
   continues until `helloMs`, with at most 8 pending connections (SEC-04, D-118). Right token but no
   common version: fatal `error` `protocol_mismatch` (the message says what to update) and the
   session fails. After the handshake, the server stops listening.
3. `studio`: `welcome` sent (language `en_us`, frozen time 6000 = noon), waiting for `ready`.
4. `ready`: a silence that is too long, a game exit or a fatal error switch to `failed` and kill the
   process tree.
5. `stop`: `shutdown`, waiting for `bye` and for the exit; after `stopMs`, the tree is killed
   (`clean: false`). `stop` never rejects.
6. `stop` before `ready`: nothing is asked of the agent, everything that exists is closed or killed.
   During `launching`, `stop` waits for the launcher to return: a game started after the stop is
   killed before `stop` resolves (no orphan Java, instance lock released). A stop requested before
   the server listens does not call the launcher at all.

The token appears in no log (it is also masked in the text of the agent's `log` messages);
`SessionReady.hello.token` is `[redacted]`.

## Default timeouts (`DEFAULT_SESSION_TIMEOUTS`)

| Timeout | Value | Reason |
|---|---|---|
| `helloMs` | 120,000 ms | The game loads its libraries, the resources and the mod: up to a minute or two on a slow disk or at a first launch. |
| `readyMs` | 120,000 ms | Creation or opening of the studio world, loading of the registries. |
| `heartbeatSilenceMs` | 20,000 ms | Protocol value (heartbeat every 2 s, `HEARTBEAT_INTERVAL_MS`): ten missed signals. Applies from `welcome`. |
| `stopMs` | 15,000 ms | World writing and client shutdown; beyond that, the game is considered stuck. |
| `renderJobMs` | 120,000 ms | One job is rendered at a time: with no reply at all during this time while jobs are waiting, the render thread is stuck (the heartbeat may continue). The session fails (`render_timeout`), the tree is killed, and `runRender` treats it as a crash. The timeout restarts at each reply. |
| `enumerateMs` | 300,000 ms | A modded or very rich version can list tens of thousands of elements, in chunks. Beyond that: `enumeration_failed`, the session fails. |
| `exitGraceMs` (option) | 1,500 ms | After the connection is cut, wait for the game to exit to tell a crash from a closed window. |

Timeouts specific to `runRender`:

| Constant | Value | Reason |
|---|---|---|
| `MANIFEST_WRITE_INTERVAL_MS` | 2,000 ms | `session.json` is rewritten at most every 2 s during rendering: an interruption loses at most 2 s of work, without rewriting a large file at each image. |
| `ABORT_DRAIN_MS` | 10,000 ms | On interruption, jobs not yet started are cancelled (`cancel`); at most this time is spent waiting for the current job to finish before stopping the game. |

## Error codes (`SessionError.code`)

| Code | Cause |
|---|---|
| `launch_failed` | The launcher failed (or the session was stopped before being ready) |
| `hello_timeout` | No `hello` within `helloMs` (an intruding connection arriving before the agent also leads to it; the message then names the reason of the last closed connection) |
| `ready_timeout` | No `ready` within `readyMs`, even if `heartbeat`s arrive |
| `agent_frozen` | No message during `heartbeatSilenceMs`; tree killed |
| `client_closed` | Window closed by the user ("the Minecraft client was closed"), or connection lost while the game is running |
| `game_crashed` | The game stopped with proof of a crash (`SessionError.crash`) |
| `invalid_token` | No longer produced since D-118, code kept for compatibility: a wrong token only closes the intruding connection, and the session ends in `hello_timeout` if the agent does not come |
| `protocol_mismatch` | No common protocol version |
| `agent_error` | Fatal `error` from the agent |
| `protocol_violation` | First message other than a valid `hello`, message reserved to the engine, out-of-sequence message; or `render` line rejected by the agent (only that job is rejected) |
| `enumeration_failed` | The agent could not list the elements (`error` with `re`), chunks out of order, or `enumerateMs` exceeded |
| `render_timeout` | No reply during `renderJobMs` while jobs are waiting; tree killed |
| `session_stopped` | Job or enumeration still pending when `stop` was requested |

A line rejected later (invalid JSON, too long...) receives a non-fatal `error` with `re`, is recorded
in the log, and the session continues.

## Observing a failure

`createRenderSession` returns a `ManagedRenderSession`: besides `RenderSession`, `failure` gives the
error, and `events.onFailed(error)` signals it when it happens (state `failed`).

## Jobs and enumeration (`RenderSession`)

- `enumerate(request)` sends `enumerate` and gathers the `inventory` chunks (`chunk` 0, 1, 2... up to
  `lastChunk`). One enumeration at a time.
- `render(job)` sends a job and returns its reply (`rendered` or `failed`). Beyond
  `MAX_OUTSTANDING_JOBS` (16) jobs without a reply, `render` throws a `RangeError` immediately: the
  caller handles back-pressure. Replies arrive in sending order (agent queue).
- `cancel('all' | jobs)` requests cancellation; jobs not yet started reply `failed` `cancelled`, the
  current job finishes.
- `outstanding` counts the jobs without a reply, `lastHeartbeat` gives the last signal (memory,
  current job).
- A session failure (crash, `render_timeout`...) rejects all pending jobs with the same
  `SessionError` as `failure`.

## A render session (`runRender`)

1. **Plan.** Icons (`inventory`) come from `item` entries, block views (`blockstate`) from `block`
   entries. The request's filter (patterns with `*` and `?` separated by commas, compared with the
   full identifier, its path and `<path>__<variant>`) keeps the wanted elements. Order: render type,
   creative inventory order (outside the inventory at the end), identifier, variant (no variant
   first); stable numbers `j-000001`, `j-000002`... Two elements that would give the same file: **no
   image**, failure `name_collision` and the list of collisions in the result (the search covers the
   whole plan, targeted or not).
   **Targeted render** (wave 06, `request.targets`, session keys `<render>:<id>#<variant>[@camera]`):
   only these jobs are rendered, with their number from the full session (numbers with gaps). A
   target absent from the plan fails the session before any render (`target_not_found`, keys in
   `failure.keys`); `[]` launches the game for the enumeration alone and the session ends
   `completed`. With shared scale, the measurement covers all entities that `kinds` and `filter`
   retain, targeted or not, so that a portrait rendered alone has the scale of the whole (D-46);
   measurements outside the targets are not written to `session.json`. A resumption also compares the
   targets (regardless of their order).
2. **Settings.** If `size × supersample` exceeds the agent's `maxCanvas`, supersampling goes down (4,
   2, then 1); without `directAlpha`, alpha switches to `matte`. Each change is recorded in
   `adjustments` with its reason. A size larger than `maxCanvas`: `canvas_too_large`. A render type
   the agent does not announce, or that the launcher's `coverage` leaves out (a version declared
   partial, D-158): jobs `failed`, source `session`, code `unsupported`, with the reason.
3. **Rendering.** At most 16 jobs in flight. Each image received goes through the checks
   (`checkRenderedFile`, replaceable by `deps.checkFile`); the agent's `missing_texture` warning
   counts as a failed check. A failed check gives `failed`, source `quality`, and the image is
   **moved** into `rejected/` (never deleted; a name already taken gets a suffix `.1`, `.2`...). A
   `failed` `empty_render` from the agent counts in `noVisual`.
4. **Crash.** The oldest job in flight (the one the agent was rendering) gets `crashes + 1`; at 3
   (`QUARANTINE_CRASHES`), it goes to `quarantined`. The others go back to `pending` without blame.
   The game is relaunched, without a new enumeration, up to `maxAttempts` launches in this pass (6 by
   default); beyond that: `attempts_exhausted`, the jobs stay `pending`. A game that was never ready
   in this pass is not relaunched (`launch_failed`, `hello_timeout`...).
5. **Interruption** (`signal`): cancellation of jobs not yet started, waiting for the current job
   (`ABORT_DRAIN_MS` at most), game stop, status `interrupted`.
6. **Resumption** (`resume: true`, same `sessionId`, same request, otherwise `RenderRunError`
   `resume_mismatch`): a `rendered` job is only kept if its file exists, passes the checks and gives
   the same pixel hash again; otherwise it is redone, and its invalid image is first moved into
   `rejected/` (`rejectedFile`). Failures of source `session` are retried; the element's failures
   (`agent`, `quality`) and quarantine stay. The game must list exactly the same elements (otherwise
   `enumeration_changed`) and accept the same settings (otherwise `settings_changed`).
7. **Manifest.** `session.json` is written atomically (temporary file, `fsync`, rename) at the
   start, at most every `MANIFEST_WRITE_INTERVAL_MS`, and at the end (`completed`, `failed` or
   `interrupted`). A failure that prevents finishing is returned in `result.failure`; only an invalid
   request and an impossible resumption throw a `RenderRunError`. The pass holds
   `<session>\session.lock` from start to end: a session already held by another pass throws
   `LockHeldError` (D-120).

### Entity portraits (wave 04)

- **Plan.** Portraits (`entity`) come from `entity` entries; each entry gives one job per camera of
  `settings.entity.cameras`, in the order `default, front, side, back`, side by side. A camera other
  than `default` enters the key (`#@side`) and the file name (`@side.png`); the camera is recorded in
  each `JobRecord`. The enumeration receives `entityVariants` (babies, tropical fish, villager
  levels) only if `entity` is requested.
- **Checks.** A portrait is checked with its margin (`qualityInputFor`:
  `padding = paddingPixels(size, padding.entity)`, check `outside_margin`).
- **Shared scale** (`settings.entity.scale = "shared"`, D-46). Before the renders, phase `measuring`:
  each pending entity job is rendered once at `SHARED_SCALE_MEASURE_SIZE` (128 px), supersampling 1,
  framed (`fit`), same margin percentage, identifier `m-…`, image in `measure/<job file>` (never
  checked nor exported). The measured `pixelsPerBlock` is carried to the final size:
  `ppb × (size − 2·paddingPixels(size, p)) / (128 − 2·paddingPixels(128, p))`. The shared scale is the
  smallest of these values × `SHARED_SCALE_SAFETY` (0.98);
  `manifest.sharedScale = { pixelsPerBlock, measured, largest }` (`largest`: key of the entity that
  sets the scale, the first in plan order in case of a tie). A failed measurement is excluded; a
  crash during the measurements counts as a crash of the measured entity (quarantine at 3). Each
  portrait is then sent with `scale: { pixelsPerBlock }`. A resumption keeps `sharedScale` and does
  not measure again; without any measurement, portraits are framed with a warning in the log.
- **No visual and identical variants.** `empty_render` counts in `noVisual`, outside the CLI's
  success rate. `findIdenticalVariants(jobs)` groups the rendered portraits of the same entity, same
  camera, same `pixelHash` and same `pixelsPerBlock` (reported by `mas render run`, without failure).
