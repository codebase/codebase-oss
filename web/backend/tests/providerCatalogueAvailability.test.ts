/**
 * While a provider's breaker is open its models stay listed but are marked
 * unavailable, so the picker shows them disabled instead of offering a model
 * that would silently run on a fallback.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/discordAlerts.js', () => ({
  sendOpsAlert: vi.fn(async () => ({ sent: true })),
  resolveOpsAlert: vi.fn(async () => ({ sent: false })),
}));

const saved = process.env.MINIMAX_API_KEY;
let availability: typeof import('../providers/providerAvailability.js');
let registry: typeof import('../providers/registry.js');

beforeAll(async () => {
  process.env.MINIMAX_API_KEY = 'test-minimax';
  availability = await import('../providers/providerAvailability.js');
  registry = await import('../providers/registry.js');
});

afterAll(() => {
  if (saved === undefined) delete process.env.MINIMAX_API_KEY;
  else process.env.MINIMAX_API_KEY = saved;
});

beforeEach(() => {
  availability._resetProviderAvailabilityForTests();
});

describe('model catalogue availability', () => {
  it('lists a healthy provider as available', () => {
    const model = registry.getAllModels({ includeUnavailable: true }).find((m) => m.id === 'MiniMax-M3');
    expect(model).toMatchObject({ available: true });
    expect(model).not.toHaveProperty('unavailableReason');
  });

  it('marks the provider models unavailable while its breaker is open', () => {
    availability.markProviderUnavailable('minimax', { model: 'MiniMax-M3', alert: vi.fn(async () => ({ sent: true })) });

    const model = registry.getAllModels({ includeUnavailable: true }).find((m) => m.id === 'MiniMax-M3');
    expect(model).toMatchObject({ available: false, unavailableReason: 'Temporarily unavailable' });
    expect(registry.getAllModels().some((m) => m.id === 'MiniMax-M3')).toBe(false);

    const item = registry.getAllModelsGrouped()
      .flatMap((g) => g.items)
      .find((i) => i.value === 'MiniMax-M3');
    expect(item).toMatchObject({ disabled: true, unavailableReason: 'Temporarily unavailable' });
  });
});
