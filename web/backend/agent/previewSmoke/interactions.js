/**
 * Guessed-interaction probes: click a primary or core-detail control, watch
 * for an observable UI transition, and run the safe search, create, and
 * persistence workflows while collecting runtime errors.
 */

import { IGNORED_CONSOLE_ERROR_PATTERNS, uniqueStrings } from '../qa/gates.js';
import {
  CHROME_ACTION_LABEL_PATTERN,
  exerciseSafeCreateDialogWorkflow,
  SECONDARY_INTERACTION_SURFACE_SELECTOR,
  UNSAFE_PRIMARY_ACTION_LABEL_PATTERN,
} from './safeCreateWorkflow.js';
import { exerciseRequestedReloadPersistence } from './reloadPersistence.js';

const PRIMARY_ACTION_LABEL_PATTERN = /\b(?:new|add|create|invite|upload|schedule|open|view|details?|assign|edit|manage)\b/i;
const HIGH_VALUE_PRIMARY_ACTION_LABEL_PATTERN = /\b(?:new|add|create|invite|upload|schedule|assign|edit|manage)\b/i;
const CORE_DETAIL_ACTION_LABEL_PATTERN = /\b(?:view|open|show)\b/i;
const CORE_DETAIL_OBJECT_LABEL_PATTERN = /\b(?:details?|record|item|order|shipment|ticket|case|task|project|invoice|customer|member|entry|request|job|incident)\b/i;

async function capturePreviewInteractionState(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    };
    const controls = Array.from(document.querySelectorAll(
      'button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"]',
    ))
      .filter(visible)
      .slice(0, 80)
      .map((element) => ({
        tag: element.tagName,
        type: element.getAttribute('type') || '',
        value: 'value' in element ? String(element.value || '') : '',
        checked: 'checked' in element ? Boolean(element.checked) : null,
        expanded: element.getAttribute('aria-expanded'),
        pressed: element.getAttribute('aria-pressed'),
        selected: element.getAttribute('aria-selected'),
        state: element.getAttribute('data-state'),
      }));
    const state = {
      url: window.location.href,
      text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim(),
      dialogs: Array.from(document.querySelectorAll('[role="dialog"], dialog[open]'))
        .filter(visible)
        .map((element) => (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240)),
      controls,
    };
    return JSON.stringify(state);
  });
}

/**
 * A click that triggers real navigation tears down the JS context the state
 * poller evaluates in. That teardown is the strongest evidence the UI
 * transitioned — reporting it as "no observable transition" hard-failed
 * working apps whose primary action was an ordinary link or location change
 * (audit P0.4). Only navigation-shaped teardown counts; other capture
 * failures are transient (mid-hydration, mid-HMR) and are retried until the
 * deadline.
 */
export function isDestroyedContextTransitionError(error) {
  return /execution context was destroyed|because of a navigation|frame (?:was|got) detached|navigating and changing/i
    .test(error?.message || '');
}

export async function waitForPreviewInteractionTransition(page, before, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(50);
    try {
      if (await capturePreviewInteractionState(page) !== before) return true;
    } catch (error) {
      if (isDestroyedContextTransitionError(error)) return true;
      // Transient capture failure — keep polling; the next document may
      // capture cleanly and differ from `before`.
    }
  }
  return false;
}

/** A button's visible label and whether QA may press it; null if unreadable. */
async function readActionButtonTarget(button) {
  try {
    return await button.evaluate((element) => ({
      label: String(
        element.getAttribute('aria-label')
        || element.getAttribute('title')
        || element.textContent
        || '',
      ).replace(/\s+/g, ' ').trim(),
      disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
      submit: element instanceof HTMLButtonElement && element.type === 'submit' && Boolean(element.form),
    }));
  } catch {
    return null;
  }
}

async function findPrimaryPreviewAction(page) {
  const buttons = await page.locator('button:visible, [role="button"]:visible').elementHandles();
  const candidates = [];
  for (const button of buttons.slice(0, 40)) {
    const target = await readActionButtonTarget(button);
    if (!target?.label || target.disabled || target.submit) continue;
    if (!PRIMARY_ACTION_LABEL_PATTERN.test(target.label)) continue;
    if (UNSAFE_PRIMARY_ACTION_LABEL_PATTERN.test(target.label)) continue;
    if (CHROME_ACTION_LABEL_PATTERN.test(target.label)) continue;
    candidates.push({
      button,
      label: target.label,
      priority: HIGH_VALUE_PRIMARY_ACTION_LABEL_PATTERN.test(target.label) ? 0 : 1,
    });
  }
  candidates.sort((left, right) => left.priority - right.priority);
  return candidates[0] || null;
}

async function findCoreDetailAction(page) {
  const buttons = await page.locator('button:visible, [role="button"]:visible').elementHandles();
  for (const button of buttons.slice(0, 40)) {
    const target = await readActionButtonTarget(button);
    if (!target?.label || target.disabled || target.submit) continue;
    if (!CORE_DETAIL_ACTION_LABEL_PATTERN.test(target.label)) continue;
    if (!CORE_DETAIL_OBJECT_LABEL_PATTERN.test(target.label)) continue;
    if (UNSAFE_PRIMARY_ACTION_LABEL_PATTERN.test(target.label)) continue;
    if (CHROME_ACTION_LABEL_PATTERN.test(target.label)) continue;
    return { button, label: target.label };
  }
  return null;
}

export async function exerciseDeliveryCoreInteraction(page) {
  const target = await findCoreDetailAction(page);
  if (!target) return { actions: [], errors: [] };

  const errors = [];
  const action = `${target.label} core interaction`;
  const onPageError = (error) => {
    errors.push(`${action} threw: ${error?.message || String(error)}`);
  };
  const onConsole = (message) => {
    if (message?.type?.() !== 'error') return;
    const messageText = String(message.text?.() || '').trim();
    if (messageText && !IGNORED_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(messageText))) {
      errors.push(`${action} logged: ${messageText}`);
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    const before = await capturePreviewInteractionState(page);
    await target.button.click({ timeout: 2_000 });
    if (!await waitForPreviewInteractionTransition(page, before)) {
      errors.push(`${action} produced no observable UI transition`);
    }
  } catch (error) {
    errors.push(`${action} could not be exercised: ${error?.message || String(error)}`);
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
  }

  return {
    actions: [`core-button:${target.label.slice(0, 80)}`],
    errors: uniqueStrings(errors),
  };
}

async function exerciseSearchResultWorkflow(page) {
  const searchSelector = 'input[type="search"]:visible, input[role="searchbox"]:visible, input[placeholder*="search" i]:visible';
  const search = page.locator(searchSelector).first();
  if (!await search.count()) return { actions: [], errors: [] };

  const captureResults = () => page.evaluate(() => {
    function visible(element) {
      var style = window.getComputedStyle(element);
      var rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    }
    var candidates = Array.from(document.querySelectorAll(
      'main article, main [role="listitem"], main tbody > tr, main > ul > li, main > section > ul > li',
    )).filter(visible);
    return {
      candidateCount: candidates.length,
      candidateText: candidates.map(function(element) {
        return String(element.innerText || '').replace(/\s+/g, ' ').trim();
      }).join('\n').slice(0, 20_000),
      bodyText: String(document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40_000),
    };
  }).catch(() => ({ candidateCount: 0, candidateText: '', bodyText: '' }));
  const resultsChanged = (left, right) => {
    if (left.candidateCount > 0 || right.candidateCount > 0) {
      return left.candidateCount !== right.candidateCount || left.candidateText !== right.candidateText;
    }
    return left.bodyText !== right.bodyText;
  };

  const before = await captureResults();
  const marker = `CodebaseQANoMatch${Date.now().toString(36)}`;
  await search.click({ timeout: 2_000 });
  await search.press('ControlOrMeta+A');
  await search.pressSequentially(marker, { delay: 5, timeout: 2_000 });
  await page.waitForTimeout(350);
  const enteredValue = await page.locator(searchSelector).first().inputValue().catch(() => '');
  let after = await captureResults();
  if (!resultsChanged(before, after)) {
    await page.locator(searchSelector).first().press('Enter').catch(() => {});
    await page.waitForTimeout(350);
    after = await captureResults();
  }
  const actions = ['search-filter-results'];
  const errors = [];
  if (enteredValue !== marker) {
    errors.push('search interaction did not retain the complete typed query');
  }
  if (!resultsChanged(before, after)) {
    errors.push('search interaction accepted text but did not change the visible results');
  }

  const currentSearch = page.locator(searchSelector).first();
  await currentSearch.click({ timeout: 2_000 }).catch(() => {});
  await currentSearch.press('ControlOrMeta+A').catch(() => {});
  await currentSearch.press('Backspace').catch(() => {});
  await page.waitForTimeout(150);
  const clearedValue = await page.locator(searchSelector).first().inputValue().catch(() => marker);
  const resultsRestored = (candidate) => (
    before.candidateCount !== after.candidateCount
      ? candidate.candidateCount === before.candidateCount
      : (before.candidateCount > 0 || after.candidateCount > 0)
        ? candidate.candidateText === before.candidateText
        : candidate.bodyText !== after.bodyText
  );
  let afterClear = await captureResults();
  let restoredResults = resultsRestored(afterClear);
  const restoreDeadline = Date.now() + 1_350;
  while (!restoredResults && Date.now() < restoreDeadline) {
    await page.waitForTimeout(50);
    afterClear = await captureResults();
    restoredResults = resultsRestored(afterClear);
  }
  if (clearedValue !== '') {
    errors.push('search interaction could not clear the entered query');
  } else if (resultsChanged(before, after) && !restoredResults) {
    errors.push('search interaction cleared its input but did not restore visible results');
  }
  return { actions, errors };
}

async function dismissResidualPrimarySurface(page) {
  const surfaces = page.locator(SECONDARY_INTERACTION_SURFACE_SELECTOR);
  const surfaceCount = Math.min(await surfaces.count(), 12);
  for (let surfaceIndex = surfaceCount - 1; surfaceIndex >= 0; surfaceIndex -= 1) {
    const surface = surfaces.nth(surfaceIndex);
    if (!await surface.isVisible().catch(() => false)) continue;
    const controls = surface.locator('button:visible, [role="button"]:visible');
    const controlCount = Math.min(await controls.count(), 16);
    for (let controlIndex = controlCount - 1; controlIndex >= 0; controlIndex -= 1) {
      const control = controls.nth(controlIndex);
      const candidate = await control.evaluate((element) => ({
        label: String(element.getAttribute('aria-label') || element.textContent || '')
          .replace(/\s+/g, ' ')
          .trim(),
        disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
      })).catch(() => null);
      if (!candidate?.label || candidate.disabled || !isSafeSurfaceDismissLabel(candidate.label)) continue;

      await control.click({ timeout: 2_000 });
      const deadline = Date.now() + 1_000;
      while (Date.now() < deadline) {
        if (!await surface.isVisible().catch(() => false)) {
          return {
            actions: [`primary-surface-dismissed:${candidate.label}`],
            errors: [],
          };
        }
        await page.waitForTimeout(50);
      }
      return {
        actions: [],
        errors: [`${candidate.label} did not close the primary interaction surface before independent checks`],
      };
    }

    return {
      actions: [],
      errors: ['primary interaction left a visible secondary surface with no safe Cancel or Close control'],
    };
  }

  // Keep the non-semantic fallback narrow: only close a viewport-covering
  // fixed form through an exact Cancel/Close control. This safely unwinds the
  // QA-opened workflow without interpreting arbitrary page controls.
  const controls = await page.locator('button:visible, [role="button"]:visible').elementHandles();
  for (const control of controls.slice(0, 64)) {
    const candidate = await control.evaluate((element) => {
      const label = String(element.getAttribute('aria-label') || element.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return null;

      let owner = element.parentElement;
      while (owner && owner !== document.body) {
        const style = window.getComputedStyle(owner);
        const rect = owner.getBoundingClientRect();
        if (
          style.position === 'fixed'
          && rect.width >= window.innerWidth * 0.8
          && rect.height >= window.innerHeight * 0.8
          && owner.querySelector('form')
        ) {
          return { label };
        }
        owner = owner.parentElement;
      }
      return null;
    }).catch(() => null);
    if (!candidate || !isSafeSurfaceDismissLabel(candidate.label)) continue;

    await control.click({ timeout: 2_000 });
    const deadline = Date.now() + 1_000;
    while (Date.now() < deadline) {
      if (!await control.isVisible().catch(() => false)) {
        return {
          actions: [`primary-surface-dismissed:${candidate.label}`],
          errors: [],
        };
      }
      await page.waitForTimeout(50);
    }
    return {
      actions: [],
      errors: [`${candidate.label} did not close the full-screen form before independent checks`],
    };
  }
  return { actions: [], errors: [] };
}

function isSafeSurfaceDismissLabel(label) {
  return /^(?:cancel|close(?: (?:the )?(?:(?:[\w-]+) ){0,3}(?:dialog|modal|form|details?|list|panel|drawer|sheet|editor|menu|popover|window))?)$/i.test(
    String(label || '').trim(),
  );
}

async function readSignInFormTarget(form) {
  try {
    return await form.evaluate((element) => {
      const submit = element.querySelector('button[type="submit"], input[type="submit"]');
      if (!submit) return null;
      const label = String(
        submit.getAttribute('aria-label')
        || submit.getAttribute('value')
        || submit.textContent
        || '',
      ).replace(/\s+/g, ' ').trim();
      if (!/^(?:sign in|log in|login)$/i.test(label)) return null;
      const password = element.querySelector('input[type="password"]');
      const identity = element.querySelector('input[type="email"], input[name*="email" i], input[name*="user" i]');
      if (!password || !identity || !password.value || !identity.value) return null;
      return { label };
    });
  } catch {
    return null;
  }
}

async function isDemoAccountChooserPage(page) {
  return page.locator('body').innerText().then((text) => (
    /\b(?:pick|choose|select) (?:a )?(?:demo )?(?:member|account|profile|user)\b[\s\S]{0,120}\b(?:sign|log)\s*in\b/i.test(text)
    || /\bdemo (?:members|accounts|profiles|users)\b/i.test(text)
  )).catch(() => false);
}

async function readChooserButtonTarget(button) {
  try {
    return await button.evaluate((element) => ({
      label: String(element.getAttribute('aria-label') || element.textContent || '')
        .replace(/\s+/g, ' ')
        .trim(),
      disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
      submit: element instanceof HTMLButtonElement && element.type === 'submit' && Boolean(element.form),
    }));
  } catch {
    return null;
  }
}

export async function exerciseSupportedPreviewInteractions(
  page,
  routeUrl,
  {
    verifyReloadPersistence = false,
    verifyEditableDraftPersistence = false,
    capturePersistedMarker = false,
    strictBusinessWorkflows = true,
  } = {},
) {
  const errors = [];
  const actions = [];
  const warnings = [];
  let persistedMarker = '';
  let interactionActive = false;
  let action = 'supported interaction';
  const recordBusinessWorkflowErrors = (workflowErrors) => {
    if (strictBusinessWorkflows) {
      errors.push(...workflowErrors);
      return;
    }
    warnings.push(...workflowErrors.map((error) => `diagnostic workflow: ${error}`));
  };

  const onPageError = (error) => {
    if (interactionActive) {
      errors.push(`${action} threw: ${error?.message || String(error)}`);
    }
  };
  const onConsole = (message) => {
    if (!interactionActive || message?.type?.() !== 'error') return;
    const text = String(message.text?.() || '').trim();
    if (text && !IGNORED_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(text))) {
      errors.push(`${action} logged: ${text}`);
    }
  };
  const onResponse = (response) => {
    if (!interactionActive || response.status() < 400) return;
    const request = response.request();
    if (!['fetch', 'xhr'].includes(request.resourceType())) return;
    try {
      const expected = new URL(routeUrl);
      const actual = new URL(response.url());
      if (actual.origin !== expected.origin) return;
      errors.push(`${action} request failed: ${request.method()} ${response.status()} ${actual.pathname}`);
    } catch {
      // A malformed response URL is already outside the supported interaction contract.
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  try {
    const primary = await findPrimaryPreviewAction(page);
    if (primary) {
      action = `${primary.label} primary interaction`;
      interactionActive = true;
      try {
        const before = await capturePreviewInteractionState(page);
        await primary.button.click({ timeout: 2_000 });
        actions.push(`primary-button:${primary.label.slice(0, 80)}`);
        const transitioned = await waitForPreviewInteractionTransition(page, before);
        if (!transitioned) {
          errors.push(`${action} produced no observable UI transition`);
        } else {
          const workflow = await exerciseSafeCreateDialogWorkflow(page, primary.label);
          actions.push(...workflow.actions);
          recordBusinessWorkflowErrors(workflow.errors);
          persistedMarker = workflow.persistedMarker || persistedMarker;
        }
      } catch (error) {
        errors.push(`${action} could not be exercised: ${error?.message || String(error)}`);
      } finally {
        interactionActive = false;
      }
    }

    // Primary and search are independent probes. Close a secondary surface
    // that QA could not safely submit so it cannot contaminate the next check.
    const hasSearch = Boolean(await page.locator(
      'input[type="search"]:visible, input[role="searchbox"]:visible, input[placeholder*="search" i]:visible',
    ).count());
    let cleanup = { actions: [], errors: [] };
    if (hasSearch) {
      action = 'primary interaction cleanup';
      interactionActive = true;
      try {
        cleanup = await dismissResidualPrimarySurface(page);
      } finally {
        interactionActive = false;
      }
    }
    actions.push(...cleanup.actions);
    errors.push(...cleanup.errors);

    // Each probe below records its own failure: one that throws must not
    // skip the probes and fallbacks after it.
    if (cleanup.errors.length === 0) {
      action = 'search interaction';
      interactionActive = true;
      try {
        const searchWorkflow = await exerciseSearchResultWorkflow(page);
        actions.push(...searchWorkflow.actions);
        errors.push(...searchWorkflow.errors);
      } catch (error) {
        errors.push(`${action} could not be exercised: ${error?.message || String(error)}`);
      } finally {
        interactionActive = false;
      }
    }

    if (verifyReloadPersistence && !actions.includes('primary-reload-persisted')) {
      action = 'reload persistence interaction';
      interactionActive = true;
      try {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });
        await page.waitForTimeout(250);
        const persistenceWorkflow = await exerciseRequestedReloadPersistence(page, {
          verifyEditableDraftPersistence,
        });
        actions.push(...persistenceWorkflow.actions);
        recordBusinessWorkflowErrors(persistenceWorkflow.errors);
        warnings.push(...(persistenceWorkflow.warnings || []));
      } catch (error) {
        recordBusinessWorkflowErrors([
          `${action} could not be exercised: ${error?.message || String(error)}`,
        ]);
      } finally {
        interactionActive = false;
      }
    }

    const forms = actions.length === 0
      ? await page.locator('form:visible').elementHandles()
      : [];
    for (const form of forms.slice(0, 8)) {
      const target = await readSignInFormTarget(form);
      if (!target) continue;
      action = `${target.label} interaction`;
      const submitHandle = await form.$('button[type="submit"], input[type="submit"]');
      if (!submitHandle) continue;
      interactionActive = true;
      try {
        await submitHandle.click({ timeout: 2_000 });
        actions.push(`form-submit:${target.label}`);
        await page.waitForTimeout(750);
      } catch (error) {
        errors.push(`${action} could not be exercised: ${error?.message || String(error)}`);
      } finally {
        interactionActive = false;
      }
      break;
    }

    // GUI users also enter demo applications through account/member chooser
    // buttons that are not HTML forms. Exercise one conservative visible
    // fallback when no search or sign-in form was usable so runtime crashes in
    // the first authenticated screen cannot pass backend QA and fail only in
    // the later harness. Destructive and commercial actions remain excluded.
    if (actions.length === 0) {
      const chooserPage = await isDemoAccountChooserPage(page);
      if (!chooserPage) return warnings.length > 0 ? { actions, errors, warnings } : { actions, errors };
      const buttons = await page.locator('button:visible, [role="button"]:visible').elementHandles();
      for (const button of buttons.slice(0, 24)) {
        const target = await readChooserButtonTarget(button);
        if (!target?.label || target.disabled || target.submit) continue;
        if (/\b(?:delete|remove|checkout|buy|purchase|pay|sign out|log out|dev tools?)\b/i.test(target.label)) continue;
        action = `${target.label} interaction`;
        interactionActive = true;
        try {
          await button.click({ timeout: 2_000 });
          actions.push(`button:${target.label.slice(0, 80)}`);
          await page.waitForTimeout(750);
        } catch (error) {
          errors.push(`${action} could not be exercised: ${error?.message || String(error)}`);
        } finally {
          interactionActive = false;
        }
        break;
      }
    }
  } catch (error) {
    errors.push(`${action} could not be exercised: ${error?.message || String(error)}`);
  } finally {
    interactionActive = false;
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
  const result = warnings.length > 0 ? { actions, errors, warnings } : { actions, errors };
  if (capturePersistedMarker && persistedMarker) result.persistedMarker = persistedMarker;
  return result;
}
