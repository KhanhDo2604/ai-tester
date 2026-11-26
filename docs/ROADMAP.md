# Roadmap details

Status lives in the roadmap table in `CLAUDE.md`. This file holds the scope of each lesson and phase. Read the section for the lesson you are working on.

## Phase 1 lessons

1. **Persistence Check: done.** Field `value` in graph and signature; `Session.revisit(path, leaveVia)`; `explore/navigation.ts` with `exitControl`; `Observation.afterRevisit`, `revisitLeftScreen`, `submittedValues`; `contracts/persistence.ts` (`checkPersistence`, `clearedFields`). ActionFeedback: silent + saved → heuristic "saves without telling the user" (level 1); silent + not saved stays a bug. FormValidationFeedback: empty submission saved silently → AMBIGUOUS.
2. **Unexpected Change Promotion.** Each contract declares `expectedChanges` (typed diff kinds). `unexpected = diff − expected − noise`; noise calibrated by a null action (capture twice, no action). Reproduced unexpected changes become `source: "sideEffect"` candidates; known bad patterns (`sessionLost`, error alert, another record changed, 5xx) count as predefined (up to 3), unknown ones max 2 and may go to the judge. Unreproduced ones only lower confidence.
3. **Count Consistency.** A count in a badge or heading ("Tasks (5)", "Cart 3") must match the items listed. Targets benchmark B2.
4. **Navigation Validity and State Transition.** Navigation controls lead to a new state (no 404, no dead click); open/close/reopen of a dialog is clean and focus returns to the opener.
5. **Export check and remaining heuristics.** Export: a `download` event or a non-empty file/link. Heuristics: error recovery (retry or way back after an error state), loading feedback (`aria-busy`, spinner or disabled control while a request takes > ~300 ms), empty states (guidance or a create action on an empty list), terminology consistency (the one heuristic that uses the LLM, grouping synonyms like "Save"/"Update").
6. **Speed.** Parallel candidate sessions (list scaling stays serial and last); smarter settle (requests done and DOM quiet ~150 ms instead of fixed 500 ms); block images, fonts, analytics via `page.route`; reload only where a contract needs it; incremental scans from stored state signatures (prepares CI). Measure per stage before setting targets.

## Phase 2: wider authentication

Import a session (`storageState`, cookies, `Authorization` header) → login helper (headed browser, user logs in once, state saved; covers SSO/MFA) → TOTP from a test secret (`otplib`) → email OTP / magic link via a test inbox (Mailpit locally, MailSlurp) → detect session expiry mid-scan and re-authenticate without counting it as a bug → several accounts and roles (enables authorization checks). CAPTCHA stays out of scope (use test keys).

## Phase 3: business logic

Three layers, from automatic to user-assisted:

1. **Entity model:** follow run-ID values across screens (create → list and detail; edit → every place updates).
2. **Built-in invariants** (count as predefined): round-trip, filter, sort, pagination (no duplicates or gaps), idempotency (double submit creates one record), totals equal the sum of parts, state-machine mining (try invalid transitions), authorization (user B cannot open user A's record).
3. **User rules** in `rules.yaml` written in plain language; the LLM translates each once into an assertion over the entity model, the user confirms it, then code checks it (`source: "userRule"`).

## Phase 4: native mobile

`AppiumDriver` (UiAutomator2 first, then XCUITest) mapping the platform accessibility tree to the same graph schema (`text`/`value` → `value`). `reset` = `pm clear` + relaunch; `reload` = kill + relaunch; `revisit` = navigate back and forward without killing the process. Network via mitmproxy for 5xx (else NoServerError is "not checked"). Accessibility via Accessibility Scanner / Espresso checks. Flutter apps need `Semantics` labels; missing labels are themselves a finding. Plan a mobile TaskFlow with the same answer key.
