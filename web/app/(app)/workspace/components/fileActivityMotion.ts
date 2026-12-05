import type { ActivityNode } from './fileActivityLayout';

export interface Point { x: number; y: number }
export interface NodeTransition {
  from: Point;
  to: Point;
  startedAt: number;
  fromOpacity: number;
}
export const ARRIVAL_MS = 720;
const ACTIVITY_HOLD_MS = 2000;
const ACTIVITY_FADE_MS = 6000;

export function recentActivityIntensity(elapsed: number) {
  return Math.max(0, Math.min(1, 1 - (elapsed - ACTIVITY_HOLD_MS) / ACTIVITY_FADE_MS));
}

export function easedPoint(from: Point, to: Point, elapsed: number, duration = ARRIVAL_MS) {
  const progress = Math.max(0, Math.min(1, elapsed / duration));
  const eased = 1 - (1 - progress) ** 3;
  return { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, progress: eased };
}

export function transitionActivityNodes(
  targets: ActivityNode[], parents: Map<string, string>, previous: Map<string, ActivityNode>,
  transitions: Map<string, NodeTransition>, at: number, animate: boolean,
) {
  const targetById = new Map(targets.map(node => [node.id, node]));
  const nodes = targets.map(target => {
    const old = previous.get(target.id);
    const transition = transitions.get(target.id);
    const changed = old && (transition ? transition.to.x !== target.x || transition.to.y !== target.y : old.x !== target.x || old.y !== target.y);
    const parentId = parents.get(target.id) ?? 'agent';
    const parent = previous.get(parentId) ?? targetById.get(parentId);
    if (!animate) transitions.delete(target.id);
    else if ((!old || changed) && target.kind !== 'agent') {
      transitions.set(target.id, {
        from: old ?? parent ?? { x: 0, y: 0 }, to: { x: target.x, y: target.y },
        startedAt: at, fromOpacity: old?.opacity ?? (old ? 1 : 0),
      });
      // Copy coordinates: the renderer mutates node objects each frame.
      const created = transitions.get(target.id)!;
      created.from = { x: created.from.x, y: created.from.y };
    }
    const moving = transitions.get(target.id);
    const position = moving ? { x: old?.x ?? moving.from.x, y: old?.y ?? moving.from.y } : target;
    return Object.assign(old ?? {}, target, {
      x: position.x, y: position.y, fx: position.x, fy: position.y,
      opacity: moving ? old?.opacity ?? moving.fromOpacity : 1,
    }) as ActivityNode;
  });
  const ids = new Set(nodes.map(node => node.id));
  for (const id of transitions.keys()) if (!ids.has(id)) transitions.delete(id);
  return nodes;
}

export function stepActivityNodes(nodes: ActivityNode[], transitions: Map<string, NodeTransition>, at: number, snap: boolean) {
  for (const node of nodes) {
    const motion = transitions.get(node.id);
    if (!motion) continue;
    const point = easedPoint(motion.from, motion.to, snap ? ARRIVAL_MS : at - motion.startedAt);
    node.x = node.fx = point.x;
    node.y = node.fy = point.y;
    node.opacity = motion.fromOpacity + (1 - motion.fromOpacity) * point.progress;
    if (point.progress >= 1) transitions.delete(node.id);
  }
}
