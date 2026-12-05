/**
 * Safe create-workflow probes: find a create dialog or inline form that QA
 * can submit with synthetic data, submit it, and confirm the new record
 * (and an optional state change on it) is visible.
 */

export const UNSAFE_PRIMARY_ACTION_LABEL_PATTERN = /\b(?:delete|remove|checkout|buy|purchase|pay|sign out|log out|publish|deploy)\b/i;
export const CHROME_ACTION_LABEL_PATTERN = /\b(?:menu|navigation|theme)\b/i;
export const SAFE_CREATE_PRIMARY_ACTION_LABEL_PATTERN = /\b(?:new|add|create)\b/i;
const SAFE_CREATE_SUBMIT_LABEL_PATTERN = /\b(?:add|create|save|submit)\b/i;
const UNSAFE_CREATE_FORM_FIELD_PATTERN = /\b(?:email|e-mail|invite|phone|telephone|password|passcode|card|billing|payment|checkout|website|url|upload|file)\b/i;
const SAFE_SYNTHETIC_CONTACT_WORKFLOW_LABEL_PATTERN = /\b(?:reservation|booking|appointment|customer|client|patient|contact|vendor|candidate)\b/i;
export const SECONDARY_INTERACTION_SURFACE_SELECTOR = [
  '[role="dialog"]:visible',
  'dialog[open]:visible',
  '[aria-modal="true"]:visible',
  '[class~="modal-backdrop"]:visible',
  '[class~="modal"]:visible',
  '[class*="modal-overlay" i]:visible',
  '[role="region"][aria-label^="add" i]:visible',
  '[role="region"][aria-label^="create" i]:visible',
  '[role="region"][aria-label^="new" i]:visible',
].join(', ');
const SAFE_PERSISTED_STATE_ACTION_LABEL_PATTERN = /^(?:approve|complete|mark(?: as)? done|resolve)$/i;

async function inspectSafeCreateFormControls(form, { allowSyntheticContact = false } = {}) {
  return form.evaluate((element, options) => {
    const visible = (control) => {
      const style = window.getComputedStyle(control);
      const rect = control.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    };
    const descriptor = (control) => {
      const id = control.getAttribute('id') || '';
      const explicitLabel = id
        ? Array.from(element.querySelectorAll('label')).find((candidate) => candidate.htmlFor === id)?.textContent
        : '';
      const containingLabel = control.closest('label')?.textContent || '';
      return [
        control.getAttribute('name'),
        id,
        control.getAttribute('aria-label'),
        control.getAttribute('placeholder'),
        explicitLabel,
        containingLabel,
      ].map((value) => String(value || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
    };
    const controls = Array.from(element.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), textarea, select'))
      .filter(visible)
      .map((control, index) => ({
        index,
        tag: control.tagName.toLowerCase(),
        type: String(control.getAttribute('type') || '').toLowerCase(),
        descriptor: descriptor(control),
        required: control.required === true,
        disabled: control.disabled === true || control.readOnly === true,
        min: control.getAttribute('min'),
        max: control.getAttribute('max'),
        step: control.getAttribute('step'),
      }));
    const unsafe = controls.some((control) => {
      const safePaymentMethodSelect = control.tag === 'select'
        && /\bpayment\s+method\b/i.test(control.descriptor)
        && !/\b(?:card\s*(?:number|holder|expiry|expiration|cvc|cvv)|billing|checkout)\b/i.test(control.descriptor);
      const contactField = ['email', 'tel', 'url'].includes(control.type)
        || /\b(?:email|e-mail|phone|telephone|website|url)\b/i.test(control.descriptor);
      return ['password', 'file'].includes(control.type)
        || (!options.allowSyntheticContact && contactField)
        || /(?:^|\s)cc-(?:name|number|exp|csc)(?:\s|$)/i.test(control.descriptor)
        || (!safePaymentMethodSelect
          && /\b(?:invite|password|passcode|card|billing|payment|checkout|upload|file)\b/i.test(control.descriptor));
    });
    const canHoldTextMarker = (control) => (
      control.tag === 'textarea'
      || (control.tag === 'input' && ['', 'text', 'search'].includes(control.type))
    );
    const markerControl = controls.find((control) => (
      !control.disabled
      && canHoldTextMarker(control)
      && /\b(?:title|name|subject|issue|review|item|task|customer|client|company|account|reference|ref|record|load|order|invoice|ticket|event|product|role|position)\b/i.test(control.descriptor)
      && !/\b(?:assignee|owner|project|team|note|description)\b/i.test(control.descriptor)
    )) || controls.find((control) => (
      !control.disabled
      && canHoldTextMarker(control)
      && /\bdescription\b/i.test(control.descriptor)
      && !/\b(?:assignee|owner|project|team|note|details?|comments?|message)\b/i.test(control.descriptor)
    ));
    return {
      controls,
      unsafe,
      markerIndex: markerControl?.index ?? -1,
    };
  }, { allowSyntheticContact }).catch(() => null);
}

async function inspectSafeCreateDialogForm(page, primaryLabel) {
  const normalizedPrimaryLabel = primaryLabel.replace(/[_-]+/g, ' ');
  if (!SAFE_CREATE_PRIMARY_ACTION_LABEL_PATTERN.test(normalizedPrimaryLabel)) return null;
  const dialog = page.locator(SECONDARY_INTERACTION_SURFACE_SELECTOR).last();
  if (!await dialog.count()) return null;
  const htmlForm = dialog.locator('form:visible').first();
  const hasForm = Boolean(await htmlForm.count());
  const form = hasForm ? htmlForm : dialog;

  const formHandle = await form.elementHandle();
  if (!formHandle) return null;
  const submitHandles = await (hasForm
    ? page.locator('button[type="submit"]:visible, input[type="submit"]:visible')
    : dialog.locator('button:visible, [role="button"]:visible, input[type="submit"]:visible')
  ).elementHandles();
  let submit = null;
  let submitLabel = '';
  let unownedSubmitLabel = '';
  for (const candidate of submitHandles) {
    const details = await candidate.evaluate((control, owner) => ({
      associated: owner instanceof HTMLFormElement
        ? (control instanceof HTMLButtonElement || control instanceof HTMLInputElement) && control.form === owner
        : owner.contains(control),
      disabled: control.disabled === true || control.getAttribute('aria-disabled') === 'true',
      label: String(
        control.getAttribute('aria-label')
        || control.getAttribute('value')
        || control.textContent
        || '',
      ).replace(/\s+/g, ' ').trim(),
    }), formHandle).catch(() => null);
    if (!details || details.disabled) continue;
    const normalizedLabel = details.label.replace(/[_-]+/g, ' ');
    if (!SAFE_CREATE_SUBMIT_LABEL_PATTERN.test(normalizedLabel)) continue;
    if (UNSAFE_CREATE_FORM_FIELD_PATTERN.test(normalizedLabel)) continue;
    if (!details.associated) {
      unownedSubmitLabel ||= details.label;
      continue;
    }
    submit = candidate;
    submitLabel = details.label;
    break;
  }
  if (!submit) {
    return unownedSubmitLabel
      ? {
          error: `${primaryLabel} primary submit action "${unownedSubmitLabel}" does not own its visible form; place it inside the form or associate it with a stable form id`,
        }
      : null;
  }

  const inspection = await inspectSafeCreateFormControls(form, {
    allowSyntheticContact: SAFE_SYNTHETIC_CONTACT_WORKFLOW_LABEL_PATTERN.test(
      `${normalizedPrimaryLabel} ${submitLabel.replace(/[_-]+/g, ' ')}`,
    ),
  });

  if (!inspection || inspection.unsafe || inspection.markerIndex < 0) return null;
  const normalizedSubmitLabel = submitLabel.replace(/[_-]+/g, ' ');
  if (!SAFE_CREATE_SUBMIT_LABEL_PATTERN.test(normalizedSubmitLabel)) return null;
  if (UNSAFE_CREATE_FORM_FIELD_PATTERN.test(normalizedSubmitLabel)) return null;
  return { dialog, form, submit, submitLabel, ...inspection };
}

export async function inspectFixedDialogActionReachability(target) {
  const dialogHandle = await target.dialog.elementHandle();
  if (!dialogHandle) return null;

  return target.submit.evaluate((control, dialog) => {
    const viewportHeight = Math.max(1, window.innerHeight || 0);
    const rect = control.getBoundingClientRect();
    if (rect.top >= -1 && rect.bottom <= viewportHeight + 1) return null;

    let fixedAncestor = null;
    for (let node = dialog; node && node !== document.documentElement; node = node.parentElement) {
      if (window.getComputedStyle(node).position === 'fixed') {
        fixedAncestor = node;
        break;
      }
    }
    if (!fixedAncestor) return null;

    for (let node = control.parentElement; node && fixedAncestor.contains(node); node = node.parentElement) {
      const style = window.getComputedStyle(node);
      const nodeRect = node.getBoundingClientRect();
      const contained = nodeRect.top >= -1 && nodeRect.bottom <= viewportHeight + 1;
      const scrollable = /^(auto|scroll)$/.test(style.overflowY)
        && node.scrollHeight > node.clientHeight + 1;
      if (contained && scrollable) return null;
      if (node === fixedAncestor) break;
    }

    const label = String(
      control.getAttribute('aria-label')
      || control.getAttribute('value')
      || control.textContent
      || control.tagName,
    ).replace(/\s+/g, ' ').trim().slice(0, 80);
    const below = rect.bottom > viewportHeight;
    return {
      label,
      overflow: Math.round(below ? rect.bottom - viewportHeight : -rect.top),
      side: below ? 'below' : 'above',
      viewportHeight,
    };
  }, dialogHandle).catch(() => null);
}

export async function inspectSafeInlineCreateForm(page) {
  const forms = page.locator('form:visible');
  const formCount = Math.min(await forms.count(), 12);
  for (let formIndex = 0; formIndex < formCount; formIndex += 1) {
    const form = forms.nth(formIndex);
    const nestedInDialog = await form.evaluate((element) => Boolean(
      element.closest('[role="dialog"], dialog'),
    )).catch(() => true);
    if (nestedInDialog) continue;

    const submits = form.locator('button[type="submit"]:visible, input[type="submit"]:visible');
    const submitCount = Math.min(await submits.count(), 8);
    for (let submitIndex = 0; submitIndex < submitCount; submitIndex += 1) {
      const submit = submits.nth(submitIndex);
      const details = await submit.evaluate((control) => ({
        disabled: control.disabled === true || control.getAttribute('aria-disabled') === 'true',
        label: String(
          control.getAttribute('aria-label')
          || control.getAttribute('value')
          || control.textContent
          || '',
        ).replace(/\s+/g, ' ').trim(),
      })).catch(() => null);
      if (!details?.label || details.disabled) continue;
      const normalizedLabel = details.label.replace(/[_-]+/g, ' ');
      if (!SAFE_CREATE_SUBMIT_LABEL_PATTERN.test(normalizedLabel)) continue;
      if (UNSAFE_CREATE_FORM_FIELD_PATTERN.test(normalizedLabel)) continue;

      const inspection = await inspectSafeCreateFormControls(form);
      if (!inspection || inspection.unsafe || inspection.markerIndex < 0) continue;
      return { form, submit, submitLabel: details.label, ...inspection };
    }
  }
  return null;
}

async function visibleTextContains(page, value) {
  return page.evaluate((needle) => {
    const visible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    };
    return Array.from(document.querySelectorAll('body *')).some((element) => (
      visible(element)
      && element.children.length === 0
      && String(element.textContent || '').includes(needle)
    ));
  }, value).catch(() => false);
}

export async function waitForVisibleText(page, value, timeoutMs = 2_500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await visibleTextContains(page, value)) return true;
    await page.waitForTimeout(50);
  }
  return false;
}

const UNSAFE_DISCOVERY_NAV_LABEL_PATTERN = /\b(?:delete|remove|reset|clear|discard|sign\s*out|log\s*out|stop|cancel|publish|deploy|download|checkout|pay)\b/i;

export async function findVisibleTextThroughSafeNavigation(page, value) {
  if (await waitForVisibleText(page, value, 750)) return true;

  const controls = page.locator(
    'nav button:visible, nav [role="tab"]:visible, [role="tablist"] [role="tab"]:visible',
  );
  const count = Math.min(await controls.count(), 16);
  for (let index = 0; index < count; index += 1) {
    const control = controls.nth(index);
    const details = await control.evaluate((element) => ({
      label: String(element.getAttribute('aria-label') || element.textContent || '')
        .replace(/\s+/g, ' ')
        .trim(),
      disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
      selected: element.getAttribute('aria-selected') === 'true',
    })).catch(() => null);
    if (!details?.label || details.disabled || details.selected) continue;
    if (UNSAFE_DISCOVERY_NAV_LABEL_PATTERN.test(details.label)) continue;
    await control.click({ timeout: 2_000 }).catch(() => {});
    if (await waitForVisibleText(page, value, 500)) return true;
  }
  return false;
}

async function waitForCreateWorkflowResult(page, dialog, marker, timeoutMs = 2_500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(50);
    const dialogOpen = await dialog.isVisible().catch(() => false);
    if (!dialogOpen && await visibleTextContains(page, marker)) return true;
  }
  const dialogOpen = await dialog.isVisible().catch(() => false);
  return !dialogOpen && findVisibleTextThroughSafeNavigation(page, marker);
}

export function stateLabelForAction(actionLabel) {
  if (/^approve$/i.test(actionLabel)) return 'approved';
  if (/^complete$/i.test(actionLabel)) return 'completed';
  if (/^mark(?: as)? done$/i.test(actionLabel)) return 'done';
  if (/^resolve$/i.test(actionLabel)) return 'resolved';
  return '';
}

async function clickCreatedItem(page, marker) {
  const matches = await page.getByText(marker, { exact: true }).all();
  for (const match of matches.slice(0, 8)) {
    if (!await match.isVisible().catch(() => false)) continue;
    const clicked = await match.evaluate((element) => {
      const target = element.closest('button, [role="button"], a, [role="row"], [role="listitem"]');
      if (!(target instanceof HTMLElement)) return false;
      target.click();
      return true;
    }).catch(() => false);
    if (clicked) {
      await page.waitForTimeout(100);
      return true;
    }
  }
  return false;
}

async function findSafePersistedStateAction(page) {
  const buttons = await page.locator('button:visible, [role="button"]:visible').elementHandles();
  for (const button of buttons.slice(0, 48)) {
    const candidate = await button.evaluate((element) => ({
      label: String(element.getAttribute('aria-label') || element.textContent || '')
        .replace(/\s+/g, ' ')
        .trim(),
      disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
    })).catch(() => null);
    if (!candidate?.label || candidate.disabled) continue;
    if (!SAFE_PERSISTED_STATE_ACTION_LABEL_PATTERN.test(candidate.label)) continue;
    return { button, label: candidate.label };
  }
  return null;
}

async function markerContextContainsState(page, marker, stateLabel) {
  return page.evaluate(({ markerText, expectedState }) => {
    const visible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width >= 1
        && rect.height >= 1;
    };
    const candidates = Array.from(document.querySelectorAll(
      'aside, article, li, tr, [role="row"], [role="listitem"], [role="dialog"], [aria-label*="details" i], [class*="detail" i], [class*="card" i]',
    ));
    return candidates.some((element) => {
      if (!visible(element)) return false;
      const text = String(element.textContent || '').replace(/\s+/g, ' ').trim();
      return text.includes(markerText) && text.toLowerCase().includes(expectedState.toLowerCase());
    });
  }, { markerText: marker, expectedState: stateLabel }).catch(() => false);
}

async function persistedStateActionSettled(page, marker, actionLabel) {
  const action = page.getByRole('button', { name: actionLabel, exact: true });
  const count = await action.count().catch(() => 0);
  let visibleCount = 0;
  let disabledCount = 0;
  for (let index = 0; index < count; index += 1) {
    const button = action.nth(index);
    if (!await button.isVisible().catch(() => false)) continue;
    visibleCount += 1;
    if (!await button.isEnabled().catch(() => true)) disabledCount += 1;
  }
  const stateLabel = stateLabelForAction(actionLabel);
  if (Boolean(stateLabel) && await markerContextContainsState(page, marker, stateLabel)) return true;
  return visibleCount === 1 && disabledCount === 1;
}

async function revealPersistedStateFilter(page, stateLabel) {
  if (!stateLabel) return '';
  const controls = await page.locator('button:visible, [role="button"]:visible').elementHandles();
  for (const control of controls.slice(0, 48)) {
    const label = await control.evaluate((element) => String(
      element.getAttribute('aria-label') || element.textContent || '',
    ).replace(/\s+/g, ' ').trim()).catch(() => '');
    const normalized = label.replace(/\s+\d+$/, '').trim();
    if (normalized.localeCompare(stateLabel, undefined, { sensitivity: 'accent' }) !== 0) continue;
    await control.click({ timeout: 2_000 });
    await page.waitForTimeout(100);
    return `primary-state-filter:${stateLabel}`;
  }
  return '';
}

async function exercisePersistedStateAction(page, marker) {
  let target = await findSafePersistedStateAction(page);
  if (!target && await clickCreatedItem(page, marker)) {
    target = await findSafePersistedStateAction(page);
  }
  if (!target) return { actions: [], errors: [] };

  const actions = [`primary-state-action:${target.label.slice(0, 80)}`];
  await target.button.click({ timeout: 2_000 });
  const deadline = Date.now() + 2_500;
  let settled = false;
  while (Date.now() < deadline) {
    await page.waitForTimeout(50);
    if (await persistedStateActionSettled(page, marker, target.label)) {
      settled = true;
      break;
    }
  }
  if (!settled) {
    return {
      actions,
      errors: [`${target.label} state action produced no durable visible transition for the created item`],
    };
  }

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });
  await page.waitForTimeout(250);
  if (!await waitForVisibleText(page, marker, 750)) {
    const filterAction = await revealPersistedStateFilter(page, stateLabelForAction(target.label));
    if (filterAction) actions.push(filterAction);
  }
  if (!await waitForVisibleText(page, marker)) {
    return {
      actions,
      errors: [`${target.label} state action lost the created item after reload`],
    };
  }
  if (!await persistedStateActionSettled(page, marker, target.label)) {
    await clickCreatedItem(page, marker);
  }
  if (!await persistedStateActionSettled(page, marker, target.label)) {
    return {
      actions,
      errors: [`${target.label} state action did not preserve its visible state after reload`],
    };
  }
  actions.push('primary-state-reload-persisted');
  return { actions, errors: [] };
}

export async function populateSafeCreateForm(target, marker) {
  const controls = target.form.locator('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):visible, textarea:visible, select:visible');
  let timeFieldIndex = 0;
  let dateTimeFieldIndex = 0;
  for (const control of target.controls) {
    if (control.disabled) continue;
    const field = controls.nth(control.index);
    if (control.tag === 'select') {
      const options = await field.locator('option:not([disabled])').count();
      if (options > 1) await field.selectOption({ index: 1 });
      continue;
    }
    if (control.type === 'checkbox' || control.type === 'radio') {
      if (control.required && !await field.isChecked()) await field.check();
      continue;
    }
    if (control.type === 'number' || control.type === 'range') {
      const min = control.min === null || control.min === '' ? Number.NaN : Number(control.min);
      const max = control.max === null || control.max === '' ? Number.NaN : Number(control.max);
      const step = control.step === null || control.step === '' ? Number.NaN : Number(control.step);
      const base = Number.isFinite(min) ? min : 0;
      const increment = Number.isFinite(step) && step > 0 ? step : 1;
      const candidate = base + increment;
      const value = Number.isFinite(max) && candidate > max ? base : candidate;
      await field.fill(String(value));
      continue;
    }
    if (control.type === 'date') {
      const existingValue = await field.inputValue().catch(() => '');
      if (existingValue) continue;
      const today = await field.evaluate(() => {
        const now = new Date();
        const year = String(now.getFullYear()).padStart(4, '0');
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      });
      await field.fill(today);
      continue;
    }
    if (control.type === 'time') {
      const isEnd = /\b(?:end|finish|until|close)\b/i.test(control.descriptor);
      const isStart = /\b(?:start|begin|open)\b/i.test(control.descriptor);
      const value = isEnd ? '12:00' : (isStart || timeFieldIndex % 2 === 0 ? '09:00' : '12:00');
      timeFieldIndex += 1;
      await field.fill(value);
      continue;
    }
    if (control.type === 'datetime-local') {
      const isEnd = /\b(?:end|finish|until|close)\b/i.test(control.descriptor);
      const isStart = /\b(?:start|begin|open)\b/i.test(control.descriptor);
      const time = isEnd ? '12:00' : (isStart || dateTimeFieldIndex % 2 === 0 ? '09:00' : '12:00');
      dateTimeFieldIndex += 1;
      await field.fill(`2099-01-01T${time}`);
      continue;
    }
    if (control.type === 'email') {
      await field.fill('qa@example.invalid');
      continue;
    }
    if (control.type === 'tel') {
      await field.fill('+1 202-555-0100');
      continue;
    }
    if (control.type === 'url') {
      await field.fill('https://example.invalid');
      continue;
    }
    if (control.index === target.markerIndex) {
      await field.fill(marker);
    } else if (/\b(?:assignee|owner|person|member)\b/i.test(control.descriptor)) {
      await field.fill('QA User');
    } else if (/\b(?:project|team|workspace)\b/i.test(control.descriptor)) {
      await field.fill('QA Project');
    } else {
      await field.fill('Created during preview workflow verification.');
    }
  }

  return target.form.evaluate((element) => (
    element instanceof HTMLFormElement
      ? element.checkValidity()
      : Array.from(element.querySelectorAll('input, textarea, select')).every((control) => (
        typeof control.checkValidity !== 'function' || control.checkValidity()
      ))
  )).catch(() => false);
}

export async function exerciseSafeCreateDialogWorkflow(page, primaryLabel) {
  const target = await inspectSafeCreateDialogForm(page, primaryLabel);
  if (!target) return { actions: [], errors: [] };
  if (target.error) return { actions: [], errors: [target.error] };

  const unreachable = await inspectFixedDialogActionReachability(target);
  if (unreachable) {
    return {
      actions: [],
      errors: [`${primaryLabel} primary dialog action "${unreachable.label}" is ${unreachable.overflow}px ${unreachable.side} the ${unreachable.viewportHeight}px preview viewport without a contained vertical scroller; keep fixed dialog actions reachable with a viewport-relative max-height and internal overflow-y auto or a sticky footer`],
    };
  }

  const marker = `Codebase QA ${Date.now().toString(36)}`;
  if (!await populateSafeCreateForm(target, marker)) {
    return {
      actions: [],
      errors: [`${primaryLabel} primary form could not populate every required field safely`],
    };
  }

  await target.submit.click({ timeout: 2_000 });
  const actions = [`primary-form-submit:${target.submitLabel.slice(0, 80)}`];
  if (!await waitForCreateWorkflowResult(page, target.dialog, marker)) {
    return {
      actions,
      errors: [`${primaryLabel} primary form submission did not close the dialog and create a visible item`],
    };
  }

  // The visible item and a localStorage effect commonly commit together.
  // Reloading on the first observable paint can beat that effect even though
  // the workflow persists correctly for a real user.
  await page.waitForTimeout(350);

  try {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 5_000 });
    await page.waitForTimeout(250);
  } catch (error) {
    return {
      actions,
      errors: [`${primaryLabel} primary workflow could not reload for persistence verification: ${error?.message || String(error)}`],
    };
  }
  if (!await findVisibleTextThroughSafeNavigation(page, marker)) {
    return {
      actions,
      errors: [`${primaryLabel} primary workflow created an item but it was not visible after reload; verify persisted-data rehydration and the initial rendered collection`],
    };
  }
  actions.push('primary-reload-persisted');
  const stateWorkflow = await exercisePersistedStateAction(page, marker);
  actions.push(...stateWorkflow.actions);
  if (stateWorkflow.errors.length > 0) {
    return { actions, errors: stateWorkflow.errors };
  }
  return { actions, errors: [], persistedMarker: marker };
}
