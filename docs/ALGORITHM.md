# Algorithm

How a scan turns a URL into findings, and why each stage works the way it does. The rules that must not break are in `CLAUDE.md` ("Architecture rules"); this file explains the mechanics behind them. Lesson scope and roadmap: `docs/ROADMAP.md`.

## Core idea

The tester behaves like a careful human tester with no source access:

1. Find every screen and every interaction a user can reach.
2. Exercise each interaction in a few fixed ways.
3. Compare what the user perceives before and after (accessibility tree, not DOM or pixels).
4. Check the observation against **contracts**: expectations written as code that every matching form or action must meet.
5. Report only what repeats on a second, independent run, ranked by how it was established (Evidence Ladder).

The LLM fills two gaps that rules cannot: classifying standalone buttons, and judging results the rules call AMBIGUOUS. It never creates a finding on its own.

## Pipeline (`scan/runScan.ts`)

| Stage | What happens | Code |
| ----- | ------------ | ---- |
| A. Explore | Build the state-flow graph of the anonymous area | `explore/exploreStates.ts` |
| B. Account and login | Sign up a throwaway account if none was given, log in, explore the authenticated area | `entity/ownAccount.ts`, `authenticate` |
| C. Detect | Turn each state's graph into form candidates and deferred standalone controls | `candidates/detectCandidates.ts` |
| D. Run forms | Execute every candidate, check form contracts; with an own account, explore again to reach record pages the tests just created, then run the new candidates | `execution/executeCandidate.ts`, `contracts/checkContracts.ts` |
| E. Run actions | Classify each standalone control with the LLM, execute it safely, check action contracts | `discovery/` , `contracts/actionContracts.ts` |
| F. Judge | AMBIGUOUS results go to the LLM judge; execution failures and unjudged results go to "Not checked" | `findings/judge.ts` |
| G. Group | Merge results by root cause | `findings/group.ts` |
| H. Reproduce and rank | Re-run each finding's first subject in a fresh context, then assign its level | `findings/reproduce.ts`, `findings/evidenceLadder.ts` |
| I. Heuristics | Accessibility (axe-core), status messages, list scaling; each gets its own level | `heuristics/` |
| J. Clean up | Delete own records with a deletion already proven to work, delete own accounts, verify each | `entity/cleanup.ts`, `removeOwnAccount` |

Findings with level 0 move to `discarded`. Every skip is written to `notChecked` with a reason.

## A. Exploration

The explorer builds a **state-flow graph**, not a link crawl.

- **Node = UI state**, identified by `stateKey`: route pattern + headings + open dialogs + field labels, numbers replaced by `#`, no free text and no values. "Cart (2)" and "Cart (3)" are one state; a login screen and a task list on the same URL are two.
- **Route pattern** collapses ids: `/tasks/12` and `/tasks/57` are `/tasks/:id`. States with a URL are deduped by pattern.
- **Edges** are same-origin links or clicks on navigation controls. A state without its own URL is reached by replaying its clicks from the entry point (`StatePath`).
- **Safety:** labels matching delete/remove/clear/reset/discard/archive/deactivate/log out are never clicked. A click that sends a non-GET request is not navigation; its target state is reported, not explored.
- **In-memory states:** each click-reached state is reloaded once. If the reload does not return to it, the app keeps that screen in memory only, so State Consistency will not compare it against a reload.
- Limits: 3 clicks deep, 12 states per session.

## C. Candidates

A candidate is one fully resolved interaction plus the contracts it is checked against. Execution never has to guess.

**Grouping** (how fields become one interaction):
- `form`: fields inside a real `<form>`.
- `adjacent`: no `<form>`, but fields followed by a button in the same container.
- `single`: one text field with no button, committed with Enter.

**Strategies** (how it is exercised):
- `emptySubmit`: clear every field, submit. Checks FormValidationFeedback.
- `validSubmit`: plausible values (`execution/fillValues.ts`, tagged with a run id), submit. Checks ActionFeedback and StateConsistency.
- `invalidFormat`: valid values except a malformed one in format fields (email, URL). Checks FormatValidation. Only generated when such a field exists.
- Every strategy also checks NoServerError.

Controls that are not part of a form and not already used as navigation become **deferred controls** for stage E.

## Observation and snapshot order

For each execution the tester captures a **state signature** (`state/signature.ts`): a field-level snapshot of what matters (fields with role, label, value and state; controls; headings; messages; landmarks). `state/diff.ts` turns two signatures into typed changes, so contracts read "what changed" from one place.

Snapshot order: **before → after → revisit → reload**.
- `revisit` leaves the screen through another known navigation control and comes back. It covers screens without an address and tests whether values survived in the app's own state.
- `reload` comes last because it wipes in-memory state.

`feedbackSignals` computes, once per before/after pair, every way the app may have responded: navigation, alert, dialog, new text, fields marked invalid, disabled submit, browser validation.

## Contracts

| Contract | Applies to | Expectation |
| -------- | ---------- | ----------- |
| FormValidationFeedback | `emptySubmit` | An empty submit is prevented or visibly answered. A submit that stays disabled counts as prevention, not as missing feedback. |
| FormatValidation | `invalidFormat` | A malformed value is rejected. Moving on means it was accepted (VIOLATION); silence is a VIOLATION; same page with only plain text is AMBIGUOUS (error or success message is a language judgment). |
| ActionFeedback | `validSubmit` | The app visibly responds. Success and rejection both pass; silence fails. |
| StateConsistency | `validSubmit` | The UI right after the action matches a fresh load of the same page. Only persistent regions (navigation, banner, headings) are compared; toasts are transient by design. |
| NoServerError | every form and action | No 5xx and no failed request. 4xx is the server working correctly and is evidence only. A friendly UI message over a 500 does not change the verdict. |
| ActionEffect | every executed action | The action changes something observable. |
| ConfirmBeforeDestructive | actions the model says need confirmation | A confirmation appears. Source is `discovered`, so it is at most an improvement. |
| DeletionEffective | destructive actions | The deleted record is gone. |

**Persistence is a signal, not a contract** (`contracts/persistence.ts`). Login, search and filter forms do not save, so "values must persist" is not universal. ActionFeedback consults it:
- silent and saved: heuristic "saves without telling the user" (level 1);
- silent and not saved: stays a bug.
FormValidationFeedback consults `clearedFields`: an empty submission that silently overwrote stored values is AMBIGUOUS.

## E. Standalone actions

1. **Classify** (`discovery/classifyControl.ts`): one LLM call per distinct control, cached. The prompt holds only the label, its location and, on non-record pages, the headings. Record pages (`:id`) leave headings out, so no user data reaches the model and the question stays identical across scans. Off-schema answers are rejected, and the control is then not executed.
2. **Execute** (`discovery/executeAction.ts`): only destructive and state-change actions run, only on a record the tester created on the same page shape, each in a fresh browser context. A wrong classification therefore costs at most a click on the tester's own record.

## F. Judge

Only AMBIGUOUS results that were actually observed reach the judge. Run ids are masked so the prompt is identical across scans and the cache stays valid. A judged violation has `source: "judged"`.

## G. Grouping by root cause

Results that share a cause become one finding:
- `server::<METHOD> <pattern> <status>`: one 5xx endpoint, however many forms hit it.
- `no-feedback::<route>::<name>`: the feedback contracts on one control.
- `silent-save::<route>::<name>`: heuristic results get their own key, so a weaker result never shares a group with a stronger one.
- `<Contract>::<route>::<name>`: everything else.

## H. Reproduction and Evidence Ladder

Each finding's first subject runs again from a fresh context against the same contracts. The level comes from **how** the finding was established, never from model confidence:

| Source | Reproduced | Level |
| ------ | ---------- | ----- |
| predefined + named standard (RFC 9110 via NoServerError) | yes | 4, bug |
| predefined | yes | 3, bug |
| predefined | no | 2, potential issue |
| judged | yes | 2, bug |
| judged | no | 0, discarded |
| discovered or heuristic | yes | 1, improvement |
| discovered or heuristic | no | 0, discarded |

To turn a bug into an improvement, change its `source`, not its `verdict`.

## I. Heuristics

- **Accessibility** (`heuristics/accessibility.ts`): axe-core, WCAG 2.1 A/AA only. Contrast is split by colour pair, since one CSS change fixes each pair.
- **Status messages** (`heuristics/statusMessages.ts`, WCAG 4.1.3): an error message that appears without a focus or page change must be in a live region. Reuses form observations; counts as repeated when seen in two separate interactions.
- **List scaling** (`heuristics/listScaling.ts`): a metamorphic check. Load a list, add a few own records, load again. A steady slowdown per record points to an N+1 query. Runs serially and last because it creates records.

## J. Safety and cleanup

- Everything the tester creates carries a run marker. Cleanup only clicks when the page shows this scan's marker.
- Cleanup only uses a deletion that already passed DeletionEffective on an own record in this scan. Otherwise leftovers are reported, not guessed at.
- Every account the scan created (its own and those from sign-up tests) is deleted; deletion is verified by a failed re-login.

## Old README section numbers

Some code comments still cite sections of an earlier, longer README. They map to this file as follows:

| Comment | Here |
| ------- | ---- |
| README §4 | C. Candidates |
| README §5 | E. Standalone actions |
| README §6 | Observation and snapshot order |
| README §7 | Contracts |
| README §8 | F. Judge |
| README §9 | H. Reproduction and Evidence Ladder |
| README §14.1 | I. Heuristics (list scaling) |
