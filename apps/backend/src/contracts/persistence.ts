import { Observation } from "../execution/executeCandidate";
import { StateSignature } from "../state/signature";

export interface PersistenceResult {
  /** true: the app kept what was submitted; false: it did not; undefined: this observation can't tell. */
  persisted?: boolean;
  evidence: string[];
}

function shows(signature: StateSignature, value: string): boolean {
  return signature.fields.some((f) => f.value === value) || signature.texts.some((t) => t.includes(value));
}

/**
 * Whether a validSubmit's values are still there after returning to the
 * screen: from a revisit on screens without an address, from the reload
 * otherwise. Only values that weren't on screen before submitting count.
 */
export function checkPersistence(obs: Observation): PersistenceResult {
  const returned = obs.afterRevisit ?? (obs.afterInMemoryOnly ? undefined : obs.afterReload);
  if (!returned || !obs.before || !obs.submittedValues) {
    return { evidence: ["could not return to the screen after submitting"] };
  }
  if (obs.afterRevisit && !obs.revisitLeftScreen) {
    return { evidence: ["no other screen to leave to, so the revisit can't tell kept values from typed ones"] };
  }

  const before = obs.before;
  const fresh = obs.submittedValues.filter((v) => v.value && !shows(before, v.value));
  if (fresh.length === 0) {
    return { evidence: ["every submitted value was already on screen before submitting"] };
  }

  const kept = fresh.filter((v) => shows(returned, v.value));
  const how = obs.afterRevisit ? "after leaving the screen and coming back" : "after reloading";
  if (kept.length > 0) {
    return { persisted: true, evidence: kept.map((v) => `"${v.label}" still shows "${v.value}" ${how}`) };
  }
  const values = fresh.map((v) => `"${v.value}"`).join(", ");
  return { persisted: false, evidence: [`none of the submitted values (${values}) is shown ${how}`] };
}

/** Fields that showed a value before an empty submission and show none after returning: the app saved the empty values. */
export function clearedFields(obs: Observation): string[] {
  const returned = obs.afterRevisit && obs.revisitLeftScreen ? obs.afterRevisit : undefined;
  if (!returned || !obs.before) return [];
  return obs.before.fields
    .filter((f) => f.value && returned.fields.some((r) => r.label === f.label && !r.value))
    .map((f) => f.label);
}
