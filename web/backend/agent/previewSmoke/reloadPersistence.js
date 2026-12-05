/**
 * Reload-persistence probes for builds that promise saved state: write a
 * marker (note field, checkbox, state action, or inline create), reload,
 * and confirm it survived.
 */

import {
  CHROME_ACTION_LABEL_PATTERN,
  inspectSafeInlineCreateForm,
  populateSafeCreateForm,
  SAFE_CREATE_PRIMARY_ACTION_LABEL_PATTERN,
  stateLabelForAction,
  UNSAFE_PRIMARY_ACTION_LABEL_PATTERN,
  waitForVisibleText,
} from './safeCreateWorkflow.js';

const SAFE_RELOAD_STATE_ACTION_LABEL_PATTERN = /^(?:approve|complete|mark(?: as)? done|resolve|restart)$/i;
const PERSISTENCE_FIELD_PATTERN = /\b(?:note|notes|comment|comments|memo|description|details?|instruction|instructions)\b/i;

async function findSafePersistenceField(page) {
  const fields = await page.locator(
    'textarea:visible, input:not([type="hidden"]):not([type="search"]):not([type="email"]):not([type="password"]):not([type="file"]):not([type="tel"]):not([type="url"]):visible',
  ).elementHandles();
  for (const field of fields.slice(0, 32)) {
    const candidate = await field.evaluate((element) => {
      const id = element.getAttribute('id') || '';
      const label = id
        ? Array.from(document.querySelectorAll('label')).find((item) => item.htmlFor === id)?.textContent
        : '';
      return {
        descriptor: [
          element.getAttribute('name'),
          id,
          element.getAttribute('aria-label'),
          element.getAttribute('placeholder'),
          label,
        ].map((value) => String(value || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' '),
        disabled: element.disabled === true || element.readOnly === true,
      };
    }).catch(() => null);
    if (!candidate || candidate.disabled || !PERSISTENCE_FIELD_PATTERN.test(candidate.descriptor)) continue;
    return field;
  }
  return null;
}

async function persistedMarkerVisibleInField(page, marker) {
  return page.locator('textarea, input').evaluateAll((fields, expected) => fields.some((field) => (
    'value' in field && String(field.value) === expected
  )), marker).catch(() => false);
}

async function findSafePersistenceCheckbox(page) {
  const fields = await page.locator('input[type="checkbox"]:visible').elementHandles();
  for (let index = 0; index < Math.min(fields.length, 32); index += 1) {
    const field = fields[index];
    const candidate = await field.evaluate((element) => ({
      checked: element.checked === true,
      disabled: element.disabled === true,
      id: element.getAttribute('id') || '',
      ariaLabel: element.getAttribute('aria-label') || '',
    })).catch(() => null);
    if (!candidate || candidate.checked || candidate.disabled) continue;
    return { field, identity: { ...candidate, index } };
  }
  return null;
}

async function persistedCheckboxChecked(page, identity) {
  return page.locator('input[type="checkbox"]').evaluateAll((fields, target) => {
    const visible = fields.filter((field) => {
      const style = window.getComputedStyle(field);
      const rect = field.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    });
    // Re-find the toggled checkbox by identity that is unique to it. A todo
    // list names every row's checkbox alike, so a name match could land on
    // an already-checked sibling and pass state that was never persisted.
    const byId = target.id
      ? visible.find((field) => field.getAttribute('id') === target.id)
      : null;
    const byLabel = !byId && target.ariaLabel
      ? visible.filter((field) => field.getAttribute('aria-label') === target.ariaLabel)
      : [];
    const match = byId || (byLabel.length === 1 ? byLabel[0] : null) || visible[target.index];
    return Boolean(match?.checked);
  }, identity).catch(() => false);
}

async function exerciseRequestedStateActionPersistence(page) {
  const buttons = await page.locator('button:visible, [role="button"]:visible').elementHandles();
  let target = null;
  for (const button of buttons.slice(0, 48)) {
    const candidate = await button.evaluate((element) => ({
      label: String(element.getAttribute('aria-label') || element.textContent || '')
        .replace(/\s+/g, ' ')
        .trim(),
      disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
    })).catch(() => null);
    if (!candidate?.label || candidate.disabled) continue;
    if (!SAFE_RELOAD_STATE_ACTION_LABEL_PATTERN.test(candidate.label)) continue;
    target = { button, label: candidate.label };
    break;
  }
  if (!target) return null;

  const captureOutcome = () => page.evaluate(({ actionLabel, stateLabel }) => {
    const visible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    };
    const normalizedText = (element) => String(
      element.getAttribute?.('aria-label')
      || element.getAttribute?.('title')
      || element.textContent
      || '',
    ).replace(/\s+/g, ' ').trim();
    const actionButtons = Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter((element) => visible(element) && normalizedText(element) === actionLabel);
    const stateMatches = stateLabel
      ? Array.from(document.querySelectorAll('body *'))
        .filter((element) => visible(element) && normalizedText(element).toLowerCase() === stateLabel)
        .length
      : 0;
    return JSON.stringify({
      location: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      actionVisible: actionButtons.length,
      actionDisabled: actionButtons.filter((element) => (
        element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true'
      )).length,
      stateMatches,
    });
  }, {
    actionLabel: target.label,
    stateLabel: stateLabelForAction(target.label),
  });

  const before = await captureOutcome();
  await target.button.click({ timeout: 2_000 });
  const transitionDeadline = Date.now() + 2_500;
  let expected = before;
  while (Date.now() < transitionDeadline && expected === before) {
    await page.waitForTimeout(50);
    expected = await captureOutcome().catch(() => before);
  }
  if (expected === before) {
    return {
      actions: [`reload-persistence:state-action:${target.label}`],
      errors: [`${target.label} reload-persistence action produced no visible state transition`],
    };
  }
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });

  const deadline = Date.now() + 2_500;
  while (Date.now() < deadline) {
    await page.waitForTimeout(50);
    if (await captureOutcome().catch(() => '') === expected) {
      return {
        actions: [
          `reload-persistence:state-action:${target.label}`,
          'reload-persistence:state-action-preserved',
        ],
        errors: [],
      };
    }
  }
  return {
    actions: [`reload-persistence:state-action:${target.label}`],
    errors: [`${target.label} visible state was lost after reload`],
  };
}

export async function exerciseRequestedReloadPersistence(page, { verifyEditableDraftPersistence = false } = {}) {
  const marker = `Codebase reload QA ${Date.now().toString(36)}`;
  const field = verifyEditableDraftPersistence
    ? await findSafePersistenceField(page)
    : null;
  if (field) {
    await field.fill(marker, { timeout: 2_000 });
    // Deliberately do not blur. A notes field that only saves on `change`
    // loses the user's latest typing when they reload directly.
    await page.waitForTimeout(900);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });
    await page.waitForTimeout(250);
    if (!await persistedMarkerVisibleInField(page, marker)) {
      return {
        actions: ['reload-persistence:editable-field'],
        errors: ['requested persisted field lost the latest visible value after a direct reload'],
      };
    }
    return { actions: ['reload-persistence:editable-field'], errors: [] };
  }

  const checkbox = await findSafePersistenceCheckbox(page);
  if (checkbox) {
    // Generated dashboards often re-render counters or progress bars while a
    // checkbox is settling. Invoke the control directly so QA observes the
    // app's handler instead of failing on Playwright's layout-stability wait.
    await checkbox.field.evaluate((element) => element.click());
    await page.waitForTimeout(350);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });
    await page.waitForTimeout(250);
    if (!await persistedCheckboxChecked(page, checkbox.identity)) {
      return {
        actions: ['reload-persistence:checkbox'],
        errors: ['requested persisted checkbox state was lost after reload'],
      };
    }
    return { actions: ['reload-persistence:checkbox'], errors: [] };
  }

  const stateAction = await exerciseRequestedStateActionPersistence(page);
  if (stateAction) return stateAction;

  const inlineCreate = await exerciseSafeInlineCreatePersistenceWorkflow(page);
  if (inlineCreate) return inlineCreate;

  const createRoute = await navigateToSafeCreateRouteForPersistence(page);
  if (createRoute?.error) {
    return {
      actions: createRoute.actions,
      errors: [createRoute.error],
    };
  }
  if (createRoute) {
    const routedCreate = await exerciseSafeInlineCreatePersistenceWorkflow(page);
    if (routedCreate) {
      return {
        actions: [...createRoute.actions, ...routedCreate.actions],
        errors: routedCreate.errors,
      };
    }
  }

  return {
    actions: [],
    errors: [],
    warnings: ['requested reload persistence, but no safe editable field, checkbox, state action, or inline create workflow could be verified'],
  };
}

async function navigateToSafeCreateRouteForPersistence(page) {
  const currentUrl = new URL(page.url());
  const pathParts = currentUrl.pathname.split('/').filter(Boolean);
  const previewRoot = pathParts[0] === 'preview' && pathParts[1]
    ? `/preview/${pathParts[1]}`
    : currentUrl.pathname.replace(/\/$/, '');
  const links = await page.locator('a[href]:visible').elementHandles();
  for (const link of links.slice(0, 48)) {
    const candidate = await link.evaluate((element) => ({
      label: String(
        element.getAttribute('aria-label')
        || element.getAttribute('title')
        || element.textContent
        || '',
      ).replace(/\s+/g, ' ').trim(),
      href: element.href,
    })).catch(() => null);
    if (!candidate?.label || !candidate.href) continue;
    if (!/^(?:new|add|create)\b/i.test(candidate.label)) continue;
    if (!SAFE_CREATE_PRIMARY_ACTION_LABEL_PATTERN.test(candidate.label)) continue;
    if (UNSAFE_PRIMARY_ACTION_LABEL_PATTERN.test(candidate.label)) continue;
    if (CHROME_ACTION_LABEL_PATTERN.test(candidate.label)) continue;

    let target;
    try {
      target = new URL(candidate.href);
    } catch {
      continue;
    }
    if (target.origin !== currentUrl.origin) continue;
    if (target.pathname !== previewRoot && !target.pathname.startsWith(`${previewRoot}/`)) continue;
    if (!/(?:^|\/)(?:new|add|create)(?:[-_][^/]+)?(?:\/|$)/i.test(target.pathname)) continue;
    if (`${target.pathname}${target.search}${target.hash}` === `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`) continue;

    const action = `reload-persistence:create-route:${candidate.label.slice(0, 80)}`;
    try {
      await link.click({ timeout: 2_000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => {});
      await page.waitForTimeout(250);
    } catch (error) {
      return {
        actions: [action],
        error: `${candidate.label} create route could not be opened for reload-persistence verification: ${error?.message || String(error)}`,
      };
    }
    return { actions: [action] };
  }
  return null;
}

async function exerciseSafeInlineCreatePersistenceWorkflow(page) {
  const target = await inspectSafeInlineCreateForm(page);
  if (!target) return null;

  const marker = `Codebase QA ${Date.now().toString(36)}`;
  const action = `reload-persistence:inline-create:${target.submitLabel.slice(0, 80)}`;
  if (!await populateSafeCreateForm(target, marker)) {
    return {
      actions: [],
      errors: [`${target.submitLabel} inline form could not populate every required field safely`],
    };
  }

  await target.submit.click({ timeout: 2_000 });
  if (!await waitForVisibleText(page, marker)) {
    return {
      actions: [action],
      errors: [`${target.submitLabel} inline form did not create a visible item`],
    };
  }

  // Text can become visible in the same React commit that schedules a
  // persistence effect. Give that normal client effect one short turn before
  // reloading so QA measures durable state instead of racing the framework.
  await page.waitForTimeout(350);

  try {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });
    await page.waitForTimeout(250);
  } catch (error) {
    return {
      actions: [action],
      errors: [`${target.submitLabel} inline create workflow could not reload for persistence verification: ${error?.message || String(error)}`],
    };
  }
  if (!await waitForVisibleText(page, marker)) {
    return {
      actions: [action],
      errors: [`${target.submitLabel} inline create workflow lost its visible item after reload`],
    };
  }
  return { actions: [action, 'reload-persistence:inline-create-preserved'], errors: [] };
}
