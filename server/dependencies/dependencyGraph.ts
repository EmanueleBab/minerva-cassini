// Operational dependency graph, kept separate from the communication graph.
// Conditions evaluate to three-valued results (true / false / null = unknown).
// Composite conditions support all-of members plus any-of alternative groups.
// Cycles are detected and reported rather than silently resolved.

import type { ConditionResult, DependencyCondition } from '../../shared/domain.ts';

export interface ConditionFacts {
  nodeOperational(nodeId: string): boolean;
  terrestrialLinkUp(linkId: string): boolean;
  /** null when timing is not yet known or not available for this evaluation pass. */
  timingUncertaintyNs(receiverId: string): number | null;
  identityTrusted(identityId: string): boolean;
  sitePowered(siteId: string): boolean;
}

export function validateDependencies(conditions: DependencyCondition[]): string[] {
  const byId = new Map(conditions.map((condition) => [condition.id, condition]));
  const errors: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string, path: string[]): void => {
    const condition = byId.get(id);
    if (!condition) {
      errors.push(`Condition ${path.at(-1) ?? '?'} references unknown condition ${id}`);
      return;
    }
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') {
      errors.push(`Dependency cycle: ${[...path, id].join(' → ')}`);
      return;
    }
    state.set(id, 'visiting');
    if (condition.kind.type === 'composite') {
      for (const child of [...condition.kind.allOf, ...condition.kind.anyOf.flat()]) visit(child, [...path, id]);
    }
    state.set(id, 'done');
  };
  for (const condition of conditions) visit(condition.id, []);
  return errors;
}

export function evaluateConditions(conditions: DependencyCondition[], facts: ConditionFacts): Map<string, ConditionResult> {
  const byId = new Map(conditions.map((condition) => [condition.id, condition]));
  const results = new Map<string, ConditionResult>();
  const inProgress = new Set<string>();

  const evaluate = (id: string): ConditionResult => {
    const cached = results.get(id);
    if (cached) return cached;
    const condition = byId.get(id);
    if (!condition) return { id, satisfied: null, explanation: `Unknown condition ${id}` };
    if (inProgress.has(id)) return { id, satisfied: null, explanation: 'Invalid dependency cycle' };
    inProgress.add(id);
    const result = evaluateOne(condition);
    inProgress.delete(id);
    results.set(id, result);
    return result;
  };

  const evaluateOne = (condition: DependencyCondition): ConditionResult => {
    const kind = condition.kind;
    switch (kind.type) {
      case 'nodeOperational': {
        const up = facts.nodeOperational(kind.nodeId);
        return { id: condition.id, satisfied: up, explanation: `${kind.nodeId} ${up ? 'operational' : 'not operational'}` };
      }
      case 'terrestrialLinkUp': {
        const up = facts.terrestrialLinkUp(kind.linkId);
        return { id: condition.id, satisfied: up, explanation: `${kind.linkId} ${up ? 'up' : 'down'}` };
      }
      case 'timingAcceptable': {
        const uncertainty = facts.timingUncertaintyNs(kind.receiverId);
        if (uncertainty === null) return { id: condition.id, satisfied: null, explanation: `${kind.receiverId} timing uncertainty unknown` };
        const ok = uncertainty <= kind.maxUncertaintyNs;
        return {
          id: condition.id,
          satisfied: ok,
          explanation: `${kind.receiverId} uncertainty ${uncertainty.toFixed(1)} ns ${ok ? '≤' : '>'} ${kind.maxUncertaintyNs} ns`,
        };
      }
      case 'identityTrusted': {
        const trusted = facts.identityTrusted(kind.identityId);
        return { id: condition.id, satisfied: trusted, explanation: `${kind.identityId} ${trusted ? 'trusted' : 'not trusted'}` };
      }
      case 'sitePower': {
        const powered = facts.sitePowered(kind.siteId);
        return { id: condition.id, satisfied: powered, explanation: `site ${kind.siteId} ${powered ? 'powered' : 'without power'}` };
      }
      case 'composite': {
        const failures: string[] = [];
        let unknown = false;
        for (const member of kind.allOf) {
          const result = evaluate(member);
          if (result.satisfied === false) failures.push(member);
          if (result.satisfied === null) unknown = true;
        }
        for (const group of kind.anyOf) {
          const groupResults = group.map(evaluate);
          if (groupResults.some((result) => result.satisfied === true)) continue;
          if (groupResults.some((result) => result.satisfied === null)) unknown = true;
          else failures.push(`none of [${group.join(', ')}]`);
        }
        if (failures.length > 0) return { id: condition.id, satisfied: false, explanation: `unsatisfied: ${failures.join('; ')}` };
        if (unknown) return { id: condition.id, satisfied: null, explanation: 'some dependencies unknown' };
        return { id: condition.id, satisfied: true, explanation: 'all dependencies satisfied' };
      }
    }
  };

  for (const condition of conditions) evaluate(condition.id);
  return results;
}

function leafConditions(conditionId: string, byId: Map<string, DependencyCondition>, seen = new Set<string>()): Set<string> {
  const condition = byId.get(conditionId);
  if (!condition || seen.has(conditionId)) return new Set();
  seen.add(conditionId);
  if (condition.kind.type !== 'composite') return new Set([conditionId]);
  const leaves = new Set<string>();
  for (const child of [...condition.kind.allOf, ...condition.kind.anyOf.flat()]) {
    for (const leaf of leafConditions(child, byId, seen)) leaves.add(leaf);
  }
  return leaves;
}

export interface SharedDependencyFinding {
  compositeId: string;
  alternatives: string[];
  sharedLeafIds: string[];
}

/** Finds any-of groups whose alternatives share leaf dependencies (common-cause failure risk). */
export function findSharedDependencies(conditions: DependencyCondition[]): SharedDependencyFinding[] {
  const byId = new Map(conditions.map((condition) => [condition.id, condition]));
  const findings: SharedDependencyFinding[] = [];
  for (const condition of conditions) {
    if (condition.kind.type !== 'composite') continue;
    for (const group of condition.kind.anyOf) {
      if (group.length < 2) continue;
      const leafSets = group.map((alternative) => leafConditions(alternative, byId));
      const [first, ...rest] = leafSets;
      if (!first) continue;
      const shared = [...first].filter((leaf) => rest.every((set) => set.has(leaf)));
      if (shared.length > 0) findings.push({ compositeId: condition.id, alternatives: group, sharedLeafIds: shared });
    }
  }
  return findings;
}
