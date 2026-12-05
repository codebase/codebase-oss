import { validate as validateBuild } from '../../codex/buildValidator.js';
import { env } from '../../lib/env.js';
import {
  previewCapabilitiesFromSession,
  previewIntentFromSession,
} from '../previewSmokeTest.js';
import { smokePreviewWithInfraRetry } from '../repair/preview.js';
import { finalizePreviewStatePayload } from '../previewStatePayload.js';
import { buildRunFor } from '../buildRun.js';

export async function validateAndSyncPreviewState({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  setPreviewState,
  skipBrowserSmoke = false,
  smokePreviewFn = undefined,
  sleepFn = undefined,
}) {
  let validation = await validateBuild({
    projectId,
    projectPath: projectDir,
    scaffoldId: session.scaffoldId,
    projectType: session.projectType,
    buildLog: run?.verdict.lastBuildError || '',
    buildExitCode: run?.verdict.lastBuildError ? 1 : 0,
    proxyPort: session.devServerPort,
  });

  const shouldBrowserSmoke =
    !skipBrowserSmoke &&
    !run?.harnessMode &&
    (
      validation?.proxyMode
      || session.projectType === 'nextjs'
      || session.devServerPort
      // A scaffold that declares browser-smoke capabilities (a playable game)
      // is smoked even though its static preview needs no dev server.
      || previewCapabilitiesFromSession(session) !== undefined
    );
  if (validation?.ok && shouldBrowserSmoke) {
    const previewUrl = `http://127.0.0.1:${env.PORT}/preview/${projectId}/`;
    const smokeOptions = {
      url: previewUrl,
      timeoutMs: 20_000,
      maxRoutes: 4,
      auditProfile: 'delivery',
      expectedIntent: previewIntentFromSession(session),
      expectedCapabilities: previewCapabilitiesFromSession(session),
      signal: run?.abort.controller?.signal,
    };
    // One retry policy for every browser smoke (repair/preview.js): transient
    // infrastructure and React hydration races get a bounded second chance,
    // everything else is the verdict.
    const smoke = await smokePreviewWithInfraRetry({
      ...smokeOptions,
      ...(smokePreviewFn ? { _smokeFn: smokePreviewFn } : {}),
      ...(sleepFn ? { _sleepFn: sleepFn } : {}),
    });
    if (!smoke.ok) {
      validation = {
        ok: false,
        reason: smoke.reason,
        hint: `Browser preview failed: ${smoke.reason}${smoke.evidence ? ` — ${smoke.evidence}` : ''}`,
        buildLog: smoke.evidence || '',
      };
    }
  }

  const previewState = finalizePreviewStatePayload({
    validation,
    currentBuildId,
    now: Date.now(),
  });
  await setPreviewState({
    projectId,
    previewState,
  });
  return validation;
}
