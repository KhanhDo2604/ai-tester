# AI App Tester

Give it a web app's URL; it explores the app, exercises every form and action like a careful tester, and reports bugs and improvements with steps to reproduce, expected vs actual, evidence, and a ready GitHub issue. No test scripts, no source access, no test account needed (it self-registers and deletes the account afterwards).

Full algorithm and design rationale: `docs/ALGORITHM.md`. User-facing intro: `README.md`.

## Repo layout

```
apps/backend/src/
  driver/        Driver + Session interfaces (types.ts); web/ holds every Playwright detail
  explore/       State-flow explorer, stateKey/routePattern, navigation controls, login
  graph/         UI Semantic Graph types and walk helpers (platform-neutral)
  candidates/    Rule-based interaction detection (forms, adjacent groups, single fields)
  discovery/     LLM classification of standalone buttons, safe action execution
  execution/     Form execution, generated values (fillValues.ts)
  state/         State signature and typed diff (diffSignatures)
  contracts/     The 8 contracts + signals (persistence.ts)
  findings/      Grouping, reproduction, LLM judge, Evidence Ladder
  heuristics/    axe-core accessibility, status messages, list scaling
  entity/        Own records and own accounts: create, find, clean up
  llm/           Ollama client and answer cache
  report/        Report, descriptions, Markdown issues, suppressions
  scan/runScan.ts  The pipeline A–J
  server/        HTTP API
  scripts/       regress, smokeDriver, checkRevisit, checkPersistence, inspectAxe, resetTaskFlow
apps/web/src/    React UI (keep as is unless asked)
docs/ALGORITHM.md, docs/ROADMAP.md
```

Test apps live outside this repo: TaskFlow (`~/Code/target-app`, seeded answer key in its README).

## Commands (Ubuntu)

```bash
# AI Tester
cd apps/backend && pnpm exec tsx src/server/server.ts      # API :4100
cd apps/web && pnpm exec vite                              # UI  :5174
cd apps/backend && pnpm exec tsc --noEmit                  # typecheck

# Test apps
cd ~/Code/target-app && npm run dev:server                 # TaskFlow API :4000
cd ~/Code/target-app && npm run dev:client                 # TaskFlow UI  :5173
cd ~/Code/target-app && npm run reset-data                 #

# Regression (run before and after every change)
LLM_PROVIDER=none LLM_CACHE=off pnpm exec tsx src/scripts/regress.ts http://localhost:5173 out.json
pnpm exec tsx src/scripts/smokeDriver.ts http://localhost:5173 /login
```

Env: `PORT` (4100), `LLM_PROVIDER` (`ollama` | `none`), `LLM_MODEL` (`qwen3:4b`), `OLLAMA_URL`, `LLM_CACHE=off`, `AI_TESTER_DEBUG=1`; web uses `VITE_API_URL` in `apps/web/.env`. Data: `apps/backend/.ai-tester-data/` (reports, suppressions), `apps/backend/.ai-tester-cache/` (LLM answers).

## Architecture rules (do not break)

1. **Driver boundary.** Only `driver/web/` imports Playwright (exception: `heuristics/accessibility.ts` via `session.web.page`, web-only). Everything else talks to `Session`: `open`, `restore`, `revisit`, `reload`, `observe`, `click`, `fill`, `settle`, `recordRequests`, `takeDialogs`. A mobile driver must plug in without engine changes.
2. **Read what the user perceives.** Everything downstream of the UI Semantic Graph reads the accessibility tree (role, name, value, state), never raw DOM, never screenshots.
3. **Code tests, AI fills two gaps.** Contracts are code. The LLM only (a) classifies standalone buttons into destructive / state-change / navigation / session / export / unknown and (b) judges AMBIGUOUS results. It never invents a finding on its own.
4. **Contracts vs signals.** A contract is an expectation every matching form/action must meet. Something that is not universally expected (e.g. persistence: login, search and filter forms do not save) is a signal a contract consults, not a contract.
5. **Evidence Ladder decides certainty** (`findings/evidenceLadder.ts`): predefined + reproduced = 3, + named standard (only RFC 9110 via NoServerError) = 4; judged max 2; discovered and heuristic max 1 (improvement); not reproduced drops. Model confidence never raises a level. Change `source`, not `verdict`, to turn a bug into an improvement.
6. **Grouping by root cause** (`findings/group.ts`). A weaker result must never share a group with a stronger one (heuristic results get their own `silent-save::` key).
7. **Safety.** Destructive/state-change actions only on records the tester created, in a fresh session. Exploration never clicks labels matching delete/remove/clear/reset/discard/archive/deactivate/log out, and a click that sends a non-GET request is not navigation. Everything created is cleaned up and each deletion verified; account deletion is verified by a failed re-login. Nothing is dropped silently: skips go to "Not checked" with a reason.
8. **State identity.** `stateKey` = route pattern + headings + dialogs + field labels, numbers → `#`, no free text, no values. States with a URL are deduped by route pattern; others by key and reached by replaying clicks (`StatePath`).
9. **Snapshot order.** after → revisit (screens without an address, leaving via a known navigation control) → reload. A reload wipes in-memory state, so it always comes last.
10. **Behaviour-preserving refactors** must leave `regress.ts` output identical on TaskFlow (only the "≈… ms per record" figure may drift).

## Conventions

- All code in English: identifiers, comments, error and validation messages.
- Comments only where needed and short; explanation belongs outside the code.
- TypeScript strict. Prefer `??` over `||` for defaults; copy narrowed properties into a `const` before using them in callbacks.
- Avoid import cycles: shared helpers go in leaf modules (e.g. `explore/navigation.ts`).
- Prettier `printWidth: 120` to match existing code.
- Commits: Conventional Commits, short subject (`feat(backend): …`).
- Always say where each file goes in the project.

## Working with Khanh

Follow the `lean-learning-coding` skill. Project-specific: verify each step with `regress.ts` on TaskFlow and the benchmark, and give the expected output from the baselines below.

## Roadmap

| Phase | Scope                                                                               | Status                     |
| ----- | ----------------------------------------------------------------------------------- | -------------------------- |
| 0     | Driver interface, state-based explorer, typed diff                                  | Done (v0.2)                |
| 1     | Persistence, Unexpected Change Promotion, remaining contracts and heuristics, speed | In progress, lesson 1 done |
| 2     | Wider authentication                                                                | Planned                    |
| 3     | Business logic                                                                      | Planned                    |
| 4     | Native mobile                                                                       | Planned                    |

### Phase 1 lessons

Scope of every lesson and of Phases 2–4: `docs/ROADMAP.md`. Read only the section you work on.

1. Persistence Check: done.
2. Unexpected Change Promotion: next.
3. Count Consistency.
4. Navigation Validity and State Transition.
5. Export check and remaining heuristics.
6. Speed.

## Session workflow

Context that exists only in chat is lost on `/clear` or auto-compact. Keep the source of truth in files.

- **End of a lesson:** run regress and compare with the baselines below; mark the lesson done here and in `docs/ROADMAP.md` with the files and functions it added; write design decisions that code does not show into `docs/ALGORITHM.md`; commit; then `/clear`.
- **Mid-lesson, long session:** `/compact` with what to keep (e.g. `/compact keep the noise calibration decisions and the files being edited`).
- **Never `/clear`** with an unrecorded decision or an unexplained regress mismatch.
- **Delegate noisy work:** use the `regress-checker` agent for regression runs and `Explore` for wide code searches; only their conclusions enter the main context.
- Do not read `.ai-tester-cache/`, `.ai-tester-data/` or `out.json` unless the task needs one specific file.

## Expected results (regression baselines)

With `LLM_PROVIDER=none` (no button classification, no judge):

- **TaskFlow** (reset data first): `[3]` "Add comment" on /tasks/:id gives no visible response; `[3]` "Create account" on /register accepts a malformed value; `[3]` After "Log in" on /login, the page shows outdated state until reloaded; `[1]` contrast #6b7280 on #eceef2; `[1]` contrast #a3a3a8 on #ffffff (/profile); `[1]` form error messages not announced; `[1]` GET /api/tasks slower per record (≈450 ms); `[1]` images without alt text.

With Qwen: TaskFlow 4/4 seeded bugs, 4/4 seeded improvements plus 2 real extras, 0/5 traps, 3 model calls on a cold cache.

## Known gaps

- Exploration assumes a persistent navigation control leads to the same place from every screen; max 3 clicks deep, 12 states per session.
- `revisit` needs another known navigation control to leave through; without one, persistence is "unknown".
- No business rules, single user per check, email+password or self sign-up only, no visual bugs, English labels only for value generation.
