/**
 * A model whose provider is temporarily unavailable is shown disabled in the
 * picker and never preselected.
 */
import { describe, it, expect } from 'vitest';
import { modelItemLabel, pickInitialModel, type GroupedModelData } from './useModels';

const groups: GroupedModelData[] = [
  { group: 'Codebase', items: [{ value: 'd4f', label: 'Codebase Auto' }] },
  {
    group: 'Z.AI',
    items: [{ value: 'glm-5.2', label: 'GLM 5.2', disabled: true, unavailableReason: 'Temporarily unavailable' }],
  },
];

describe('model picker availability', () => {
  it('labels a disabled model as temporarily unavailable', () => {
    expect(modelItemLabel(groups[1]!.items[0]!)).toBe('GLM 5.2 — temporarily unavailable');
    expect(modelItemLabel(groups[0]!.items[0]!)).toBe('Codebase Auto');
  });

  it('does not preselect a saved model that is temporarily unavailable', () => {
    expect(pickInitialModel(['d4f', 'glm-5.2'], groups, ['glm-5.2', null, 'd4f'])).toBe('d4f');
    expect(pickInitialModel(['d4f', 'glm-5.2'], groups, ['glm-5.2'])).toBe('d4f');
  });

  it('keeps a saved model that can run', () => {
    expect(pickInitialModel(['d4f', 'glm-5.2'], [], ['glm-5.2', null, 'd4f'])).toBe('glm-5.2');
  });
});
