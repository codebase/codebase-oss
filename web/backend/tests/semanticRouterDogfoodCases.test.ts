import { describe, expect, it } from 'vitest';
import {
  BROKEN_PROJECT_REPAIRS,
  ROUTINE_FOLLOW_UPS,
  SEMANTIC_ROUTER_DOGFOOD_CASES,
  terminalObservationTimeoutMs,
  validateSemanticRouterDogfoodMatrix,
} from '../scripts/semantic-router-dogfood-cases.mjs';

describe('semantic router dogfood matrix', () => {
  it('contains exactly four measured turns in every required category', () => {
    expect(validateSemanticRouterDogfoodMatrix()).toEqual({
      'visual-landing': 4,
      game: 4,
      dashboard: 4,
      'complex-application': 4,
      'routine-follow-up': 4,
      'broken-project-repair': 4,
    });
  });

  it('extends only terminal observation after backend timeout salvage begins', () => {
    const base = 20 * 60_000;
    expect(terminalObservationTimeoutMs({}, base)).toBe(base);
    expect(terminalObservationTimeoutMs({
      routing: { deterministicRecovery: { reason: 'other-recovery' } },
    }, base)).toBe(base);
    expect(terminalObservationTimeoutMs({
      routing: {
        deterministicRecovery: { reason: 'validate-files-after-model-timeout' },
      },
    }, base)).toBe(25 * 60_000);
  });

  it('uses valid source projects for follow-ups and deliberately broken repairs', () => {
    const byId = new Map(SEMANTIC_ROUTER_DOGFOOD_CASES.map((testCase) => [testCase.id, testCase]));
    for (const followUp of ROUTINE_FOLLOW_UPS) {
      expect(byId.has(followUp.sourceId)).toBe(true);
    }
    for (const repair of BROKEN_PROJECT_REPAIRS) {
      expect(byId.get(repair.sourceId)?.breakPath).toBeTruthy();
    }
  });
});
