import { Candidate, FieldTarget } from "../candidates/types";
import { DEFAULT_EXCLUDE_LINK_PATTERN, ScanConfig } from "../config/scanConfig";
import { Driver, errorText, RequestRecord, Session, SessionStorage } from "../driver/types";
import { exitControl } from "../explore/navigation";
import { stateKey } from "../explore/stateKey";
import { measureNoise } from "../state/noise";
import { captureSignature, StateSignature } from "../state/signature";
import { formatKind, malformedValue, newRunId, valueForField } from "./fillValues";

export type { RequestRecord } from "../driver/types";

/** Everything observed while executing one candidate — the input to Contract Check. */
export interface Observation {
  candidate: Candidate;
  /** Signature before any field was touched. */
  before?: StateSignature;
  /** changeKey()s that differ with no action at all (null action), measured on the `before` screen. */
  noise?: Set<string>;
  /** Signature after submitting (or after filling, when submit stayed disabled). */
  after?: StateSignature;
  /** Signature after reloading the state `after` was taken in (validSubmit only). */
  afterReload?: StateSignature;

  // Signature after reloading the state `after` was taken in (validSubmit only).
  afterRevisit?: StateSignature;
  /** Whether the revisit left the screen before returning, so the app had to rebuild it. */
  revisitLeftScreen?: boolean;

  submittedValues?: { label: string; value: string }[];

  /**
   * The state the action led to is known not to survive a reload (the app
   * keeps it in memory only), so a reload comparison says nothing about it.
   */
  afterInMemoryOnly?: boolean;
  /** Whether the interaction was actually committed (clicked or Enter pressed). */
  submitted: boolean;
  /** Submit control was disabled at the moment of submitting. */
  submitDisabled: boolean;
  /** The platform's built-in input validation blocked submission. */
  nativeValidationBlocked: boolean;
  /** Messages of native alert / confirm dialogs that appeared. */
  nativeDialogs: string[];
  /** Data requests the interaction triggered, with their outcome. */
  requests: RequestRecord[];
  /** Run id the generated values were built from, so they can be derived again (e.g. a sign-up's login). */
  runId?: string;
  /** Set when the interaction itself could not be carried out. */
  error?: string;
}

export interface ExecutionContext {
  driver: Driver;
  config: ScanConfig;
  /** Keys of states that a reload does not return to (from exploration). */
  inMemoryStates?: Set<string>;
  navigation?: Set<string>;
}

/**
 * Deterministic Execution — stage D. Runs one candidate in a fresh session,
 * so every execution starts from the same state and one candidate can never
 * leak state (a login, a half-filled form) into the next.
 */
export async function executeCandidate(
  ctx: ExecutionContext,
  candidate: Candidate,
  storage?: SessionStorage,
): Promise<Observation> {
  const observation: Observation = {
    candidate,
    submitted: false,
    submitDisabled: false,
    nativeValidationBlocked: false,
    nativeDialogs: [],
    requests: [],
  };

  const session = await ctx.driver.newSession(storage);
  // Only requests made while the interaction runs are recorded, so each one belongs to this candidate.
  const recorder = session.recordRequests();

  try {
    await session.restore(candidate.path);
    observation.before = await captureSignature(session);
    if (observation.before.route !== candidate.route) {
      throw new Error(`Could not reach ${candidate.route}; landed on ${observation.before.route}`);
    }
    observation.noise = await measureNoise(session, observation.before);

    recorder.start();
    observation.runId = await fillForm(session, candidate, ctx.config);
    if (candidate.strategy === "validSubmit")
      observation.submittedValues = typedValues(candidate, ctx.config, observation.runId);

    Object.assign(observation, await submitCandidate(session, candidate));
    observation.after = await captureSignature(session);
    observation.requests = recorder.stop();

    // Revisit before reloading: a reload wipes whatever the app keeps only in memory.
    const checksSaving = candidate.strategy === "validSubmit" || candidate.strategy === "emptySubmit";
    if (checksSaving && observation.submitted) {
      observation.afterInMemoryOnly = ctx.inMemoryStates?.has(stateKey(observation.after)) ?? false;
      if (candidate.path.steps.length > 0) {
        const exclude = ctx.config.excludeLinkPattern ?? DEFAULT_EXCLUDE_LINK_PATTERN;
        const leaveVia = exitControl(await session.observe(), candidate.path, ctx.navigation ?? new Set(), exclude);
        observation.revisitLeftScreen = leaveVia !== undefined;
        await session.revisit(candidate.path, leaveVia);
        observation.afterRevisit = await captureSignature(session);
      }
    }
    if (candidate.strategy === "validSubmit" && observation.submitted) {
      await session.reload();
      observation.afterReload = await captureSignature(session);
    }
  } catch (err) {
    observation.error = errorText(err);
  } finally {
    if (observation.requests.length === 0) observation.requests = recorder.stop();
    observation.nativeDialogs = session.takeDialogs();
    await session.close();
  }

  return observation;
}

function typedValues(candidate: Candidate, config: ScanConfig, runId: string): { label: string; value: string }[] {
  return candidate.fields
    .filter((f) => f.role !== "checkbox" && f.tag !== "select" && f.inputType !== "password")
    .map((f) => ({ label: f.label, value: valueFor(f, candidate, config, runId) }));
}

export function valueFor(field: FieldTarget, candidate: Candidate, config: ScanConfig, runId: string): string {
  if (candidate.strategy === "emptySubmit") return "";
  const kind = formatKind(field);
  if (candidate.strategy === "invalidFormat" && kind) return malformedValue(kind, runId);
  return valueForField(field, candidate.isCredentialForm, config, runId);
}

/**
 * Commits the interaction the way a user would: clicking the submit
 * control, or pressing Enter in the last text field when there is none.
 * A disabled submit control is recorded, not clicked.
 */
export async function submitCandidate(
  session: Session,
  candidate: Candidate,
): Promise<Pick<Observation, "submitted" | "submitDisabled" | "nativeValidationBlocked">> {
  if (candidate.submitMode === "enter" || !candidate.submit) {
    await session.pressEnter(candidate.fields[candidate.fields.length - 1]);
    return {
      submitted: true,
      submitDisabled: false,
      nativeValidationBlocked: false,
    };
  }

  if (await session.isDisabled(candidate.submit)) {
    return {
      submitted: false,
      submitDisabled: true,
      nativeValidationBlocked: false,
    };
  }

  const nativeValidationBlocked = await session.nativeValidationBlocks(candidate.submit);
  await session.click(candidate.submit);
  return { submitted: true, submitDisabled: false, nativeValidationBlocked };
}

/**
 * Fills every field according to the strategy: emptySubmit clears
 * everything, validSubmit fills plausible values, invalidFormat fills a
 * malformed value into format fields (email, URL). Fields a user couldn't
 * edit are skipped.
 */
export async function fillForm(
  session: Session,
  candidate: Candidate,
  config: ScanConfig,
  runId: string = newRunId(),
): Promise<string> {
  const fillWithValues = candidate.strategy !== "emptySubmit";

  for (const field of candidate.fields) {
    if (field.role === "checkbox") await session.setChecked(field, fillWithValues);
    else if (field.tag === "select") await session.selectOption(field, fillWithValues ? 1 : 0);
    else await session.fill(field, valueFor(field, candidate, config, runId));
  }

  // The run id is embedded in every generated value, so whatever this submission creates can be found again.
  return runId;
}
