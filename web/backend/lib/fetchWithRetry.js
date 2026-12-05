const DEFAULT_ATTEMPTS = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

function createTimeoutSignal(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`fetch timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const abortFromParent = () => {
    controller.abort(parentSignal.reason);
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      abortFromParent();
    } else {
      parentSignal.addEventListener('abort', abortFromParent, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', abortFromParent);
    },
  };
}

export async function fetch(input, init = {}, options = {}) {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const timeout = createTimeoutSignal(init.signal, timeoutMs);
    try {
      const response = await globalThis.fetch(input, {
        ...init,
        signal: timeout.signal,
      });

      if (!isTransientStatus(response.status) || attempt === attempts) {
        // Callers that consume a body here retain cancellation/deadline
        // coverage until parsing finishes. The default remains a Response.
        return options.readResponse ? await options.readResponse(response) : response;
      }

      lastError = new Error(`fetch failed with HTTP ${response.status}`);
    } catch (error) {
      if (init.signal?.aborted || attempt === attempts) {
        throw error;
      }
      lastError = error;
    } finally {
      timeout.cleanup();
    }

    await sleep(retryDelayMs * attempt);
  }

  throw lastError ?? new Error('fetch failed');
}
