/**
 * Record a provider fallback on the build's routing receipt and tell the user.
 *
 * A user who picks a model whose provider is down must not be told the build
 * ran on it. The receipt's `actualModel` is what billing and the build record
 * read; the `model-fallback` event is what the workspace shows. The event
 * fires once per fallback target per build — the fallback repeats on every
 * turn and the progress log must not.
 */
import { PROVIDERS } from '../providers/registry.js';

const _announced = new WeakMap(); // receipt (or session) -> Set<toModel>

function modelDisplayName(modelId) {
  for (const provider of Object.values(PROVIDERS)) {
    const model = provider.models?.find((m) => m.id === modelId);
    if (model) return model.name || modelId;
  }
  return modelId;
}

export function recordProviderFallback(session, { fromModel, toModel, error, skipped = false, phase }, sendAll) {
  if (!session || !toModel) return false;
  const receipt = session.currentRoutingReceipt;
  if (receipt) {
    receipt.providerFallback = {
      fromModel,
      toModel,
      error,
      ...(skipped ? { skipped: true } : {}),
      ...(phase ? { phase } : {}),
      at: Date.now(),
    };
    receipt.actualModel = toModel;
  }

  // Each build gets a fresh receipt, so keying on it resets per build.
  const scope = receipt ?? session;
  let announced = _announced.get(scope);
  if (!announced) {
    announced = new Set();
    _announced.set(scope, announced);
  }
  if (announced.has(toModel)) return false;
  announced.add(toModel);

  const fromName = modelDisplayName(fromModel);
  const toName = modelDisplayName(toModel);
  sendAll?.('model-fallback', {
    fromModel,
    toModel,
    fromModelName: fromName,
    toModelName: toName,
    message: `${fromName} is temporarily unavailable, so ${toName} is building this instead.`,
  });
  return true;
}
