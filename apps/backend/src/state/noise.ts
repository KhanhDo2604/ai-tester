import { Session } from "../driver/types";
import { diffSignatures, StateChange } from "./diff";
import { captureSignature, StateSignature } from "./signature";

/** Stable identity of a change; numbers → # so "3s ago" and "5s ago" are the same change. */
export function changeKey(change: StateChange): string {
  const value = change.kind === "routeChanged" ? change.to : "text" in change ? change.text : change.label;
  return `${change.kind}::${value.replace(/\d+/g, "#")}`;
}

/** Null action: wait, capture the same screen again with nothing done; whatever differs is noise. */
export async function measureNoise(session: Session, first: StateSignature): Promise<Set<string>> {
  await session.settle();
  const second = await captureSignature(session);
  return new Set(diffSignatures(first, second).map(changeKey));
}
