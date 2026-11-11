import { ElementTarget, StatePath } from "../driver/types";
import { UISemanticGraph } from "../graph/types";
import { walk } from "../graph/walk";

/** Identity of a navigation control across screens, with numbers ignored. */
export function navigationId(target: { role: string; label: string }): string {
  return `${target.role}::${target.label.replace(/\d+/g, "#")}`;
}

const PERSISTENT_REGION_ROLES = new Set(["navigation", "banner"]);
const NAVIGATION_ROLES = new Set(["tab", "menuitem"]);

/** Never clicked while exploring, whatever region they sit in. */
const UNSAFE_LABEL = /delete|remove|clear|reset|discard|archive|deactivate/i;

interface NavigationControl {
  target: ElementTarget;
  /** Sits in a navigation or banner landmark, so it is the same control on every screen. */
  persistent: boolean;
}

/**
 * Controls treated as navigation: buttons in navigation and banner
 * landmarks, and tabs and menu items anywhere. Buttons inside forms are
 * submissions, not navigation. Everything else stays for Semantic Contract
 * Discovery to classify.
 */
export function navigationControls(graph: UISemanticGraph, exclude: RegExp): NavigationControl[] {
  const controls: NavigationControl[] = [];
  walk(graph.root, (node, ancestors) => {
    const label = node.label?.trim();
    if (!label || node.state.disabled || ancestors.some((a) => a.type === "form")) return;
    const persistent = ancestors.some((a) => PERSISTENT_REGION_ROLES.has(a.role));
    if (!(node.type === "button" && persistent) && !NAVIGATION_ROLES.has(node.role)) return;
    if (exclude.test(label) || UNSAFE_LABEL.test(label)) return;
    controls.push({
      target: { role: node.role, label, anyNumbers: /\d/.test(label) },
      persistent,
    });
  });
  return controls;
}

export function exitControl(
  graph: UISemanticGraph,
  path: StatePath,
  known: Set<string>,
  exclude: RegExp,
): ElementTarget | undefined {
  const onPath = new Set(path.steps.map(navigationId));
  return navigationControls(graph, exclude).find(
    (c) => c.persistent && known.has(navigationId(c.target)) && !onPath.has(navigationId(c.target)),
  )?.target;
}
