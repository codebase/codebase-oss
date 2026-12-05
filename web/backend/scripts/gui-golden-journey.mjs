import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promises as fs } from 'node:fs';

import {
  auditGuiPreview,
  captureInteractionState,
  exerciseNamedInteraction,
} from './semantic-router-gui-audit.mjs';
import {
  exerciseSupportedPreviewInteractions,
  findVisibleTextThroughSafeNavigation,
} from '../agent/previewSmokeTest.js';

const DEFAULT_BASE_URL = 'http://localhost:3000';
const DEFAULT_BUILD_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_FOLLOW_UP_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_CANCEL_SETTLE_MS = 15_000;

export const GOLDEN_GUI_CASES = Object.freeze([
  {
    id: 'react-contacts',
    startingPoint: 'Dashboard',
    expectedScaffoldId: 'scaffold-react',
    modelId: 'd4f',
    modelLabel: 'Codebase Auto',
    prompt: 'Build Golden Contacts, a polished React/Vite contact dashboard. Show the exact heading "Golden Contacts", searchable sample contacts, responsive desktop and mobile layouts, and an "Add contact" button that opens an accessible modal form. Persist created contacts across reloads in localStorage. Use local demo state and no external runtime assets.',
    initialMarker: 'Golden Contacts',
    primaryAction: 'Add contact',
    followUp: 'Add a clearly visible status badge beside the main heading with the exact text "Follow-up verified". Preserve the current design and behavior.',
    followUpMarker: 'Follow-up verified',
    cancelledMarker: 'Cancelled mutation appeared',
  },
  {
    id: 'next-planner',
    startingPoint: 'Web app',
    expectedScaffoldId: 'scaffold-next',
    modelId: 'd4f',
    modelLabel: 'Codebase Auto',
    prompt: 'Build Golden Planner, a polished Next.js weekly planning app. Show the exact heading "Golden Planner", realistic local events, responsive desktop and mobile layouts, and an "Add event" button that opens an accessible modal form. Persist created events across reloads in localStorage. Use local demo state and no external runtime assets.',
    initialMarker: 'Golden Planner',
    primaryAction: 'Add event',
    followUp: 'Add a clearly visible status badge beside the main heading with the exact text "Follow-up verified". Preserve the current design and behavior.',
    followUpMarker: 'Follow-up verified',
    cancelledMarker: 'Cancelled mutation appeared',
  },
  {
    id: 'vanilla-workshops',
    startingPoint: 'Dashboard',
    expectedScaffoldId: 'scaffold-vanilla',
    modelId: 'd4f',
    modelLabel: 'Codebase Auto',
    prompt: 'Build Golden Workshops, a polished vanilla JavaScript workshop operations dashboard with no framework. Show the exact heading "Golden Workshops", realistic local sessions and filters, responsive desktop and mobile layouts, and an "Add session" button that opens an accessible modal form. Persist created sessions across reloads in localStorage and across responsive workspace remounts. Use local demo state and no external runtime assets.',
    initialMarker: 'Golden Workshops',
    primaryAction: 'Add session',
    followUp: 'Add a clearly visible status badge beside the main heading with the exact text "Follow-up verified". Preserve the current design and behavior.',
    followUpMarker: 'Follow-up verified',
    cancelledMarker: 'Cancelled mutation appeared',
  },
  {
    id: 'react-inventory',
    startingPoint: 'Dashboard',
    expectedScaffoldId: 'scaffold-react',
    modelId: 'd4f',
    modelLabel: 'Codebase Auto',
    prompt: 'Build Golden Inventory, a polished React/Vite inventory dashboard. Show the exact heading "Golden Inventory", realistic stock rows and filters, responsive desktop and mobile layouts, and an "Add item" button that opens an accessible modal form. Persist created items across reloads in localStorage. Use local demo state and no external runtime assets.',
    initialMarker: 'Golden Inventory',
    primaryAction: 'Add item',
    followUp: 'Add a clearly visible status badge beside the main heading with the exact text "Follow-up verified". Preserve the current design and behavior.',
    followUpMarker: 'Follow-up verified',
    cancelledMarker: 'Cancelled mutation appeared',
  },
  {
    id: 'next-support',
    startingPoint: 'Web app',
    expectedScaffoldId: 'scaffold-next',
    modelId: 'd4f',
    modelLabel: 'Codebase Auto',
    prompt: 'Build Golden Support, a polished Next.js customer support workspace. Show the exact heading "Golden Support", realistic local tickets and status filters, responsive desktop and mobile layouts, and a "New ticket" button that opens an accessible modal form. Persist created tickets across reloads in localStorage. Use local demo state and no external runtime assets.',
    initialMarker: 'Golden Support',
    primaryAction: 'New ticket',
    followUp: 'Add a clearly visible status badge beside the main heading with the exact text "Follow-up verified". Preserve the current design and behavior.',
    followUpMarker: 'Follow-up verified',
    cancelledMarker: 'Cancelled mutation appeared',
  },
  {
    id: 'react-tasks',
    startingPoint: 'Dashboard',
    expectedScaffoldId: 'scaffold-react',
    modelId: 'd4f',
    modelLabel: 'Codebase Auto',
    prompt: 'Build Golden Tasks, a polished React/Vite task board. Show the exact heading "Golden Tasks", realistic local tasks and status columns, responsive desktop and mobile layouts, and an "Add task" button that opens an accessible modal form. Persist created tasks across reloads in localStorage. Use local demo state and no external runtime assets.',
    initialMarker: 'Golden Tasks',
    primaryAction: 'Add task',
    followUp: 'Add a clearly visible status badge beside the main heading with the exact text "Follow-up verified". Preserve the current design and behavior.',
    followUpMarker: 'Follow-up verified',
    cancelledMarker: 'Cancelled mutation appeared',
  },
]);

export const GOLDEN_RELEASE_CASE_IDS = Object.freeze([
  'react-contacts',
  'next-planner',
  'vanilla-workshops',
]);

export const GOLDEN_NIGHTLY_CASE_IDS = Object.freeze(
  GOLDEN_GUI_CASES.map((entry) => entry.id),
);

export function parseGoldenJourneyArgs(argv = process.argv.slice(2), env = process.env) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg?.startsWith('--')) continue;
    const [name, inline] = arg.slice(2).split('=', 2);
    if (inline !== undefined) {
      values.set(name, inline);
      continue;
    }
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      values.set(name, next);
      index += 1;
    } else {
      values.set(name, 'true');
    }
  }

  const caseId = values.get('case') || env.CODEBASE_GUI_CASE || GOLDEN_GUI_CASES[0].id;
  if (values.has('qa-token')) {
    throw new Error('Pass the QA token through CODEBASE_GUI_QA_TOKEN, never a process argument');
  }
  const selectedCase = GOLDEN_GUI_CASES.find((entry) => entry.id === caseId);
  if (!selectedCase) {
    throw new Error(`Unknown golden GUI case "${caseId}". Expected one of: ${GOLDEN_GUI_CASES.map((entry) => entry.id).join(', ')}`);
  }

  const baseUrl = new URL(values.get('base-url') || env.CODEBASE_GUI_BASE_URL || DEFAULT_BASE_URL);
  const artifactDir = path.resolve(
    values.get('artifact-dir')
      || env.CODEBASE_GUI_ARTIFACT_DIR
      || path.join('output', 'gui-golden-journey', `${Date.now()}-${selectedCase.id}`),
  );
  return {
    baseUrl: baseUrl.origin,
    artifactDir,
    selectedCase,
    qaToken: env.CODEBASE_GUI_QA_TOKEN || '',
    qaTokenFile: values.get('qa-token-file') || env.CODEBASE_GUI_QA_TOKEN_FILE || '',
    storageStatePath: values.get('storage-state') || env.CODEBASE_GUI_STORAGE_STATE || '',
    buildTimeoutMs: positiveInteger(values.get('build-timeout-ms') || env.CODEBASE_GUI_BUILD_TIMEOUT_MS, DEFAULT_BUILD_TIMEOUT_MS),
    followUpTimeoutMs: positiveInteger(values.get('follow-up-timeout-ms') || env.CODEBASE_GUI_FOLLOW_UP_TIMEOUT_MS, DEFAULT_FOLLOW_UP_TIMEOUT_MS),
    cancelSettleMs: positiveInteger(values.get('cancel-settle-ms') || env.CODEBASE_GUI_CANCEL_SETTLE_MS, DEFAULT_CANCEL_SETTLE_MS),
    headless: (values.get('headed') || env.CODEBASE_GUI_HEADED) !== 'true',
  };
}

export function validateGoldenJourneyReceipt(receipt) {
  const failures = [];
  const require = (condition, message) => {
    if (!condition) failures.push(message);
  };
  require(receipt?.auth?.established === true, 'authenticated product session was not established');
  require(
    ['storage-state', 'qa-session'].includes(receipt?.auth?.mode),
    'authentication proof mode was not recorded',
  );
  if (receipt?.auth?.mode === 'storage-state') {
    require(receipt?.auth?.humanSession === true, 'stored browser state did not prove a real signed-in user');
  }
  require(receipt?.scaffoldPreviewObserved === true, 'baseline scaffold preview was not observed');
  require(receipt?.primaryInteraction?.transitioned === true, 'primary action produced no measurable transition');
  require(receipt?.primaryWorkflow?.verified === true, 'primary workflow did not create a visible record');
  require(
    receipt?.primaryWorkflow?.actions?.some((action) => action.startsWith('primary-form-submit:')),
    'primary workflow form was not submitted',
  );
  require(
    receipt?.primaryWorkflow?.actions?.includes('primary-reload-persisted'),
    'created record did not survive preview reload',
  );
  if (receipt?.primaryWorkflow?.verified === true) {
    require(
      receipt?.primaryWorkflow?.deviceRoundTrip?.verified === true,
      'created record did not survive the workspace Mobile/Desktop remount',
    );
  }
  require(receipt?.responsiveAudit?.ok === true, 'responsive public-preview audit did not pass');
  const responsiveInteractions = receipt?.responsiveAudit?.viewports || [];
  require(
    responsiveInteractions.length === 3
      && responsiveInteractions.every((viewport) => (
        viewport.interactionTransitioned === true && viewport.dialogVisible === true
      )),
    'primary action was not interactive at desktop, tablet, and mobile sizes',
  );
  require(receipt?.followUp?.verified === true, 'follow-up marker was not verified in the preview');
  require(receipt?.followUpAudit?.ok === true, 'follow-up damaged the responsive public preview');
  const followUpInteractions = receipt?.followUpAudit?.viewports || [];
  require(
    followUpInteractions.length === 3
      && followUpInteractions.every((viewport) => (
        viewport.interactionTransitioned === true && viewport.dialogVisible === true
      )),
    'primary action stopped working after the follow-up at one or more viewport sizes',
  );
  require(receipt?.reload?.restored === true, 'workspace reload did not restore the changed project');
  require(receipt?.reload?.historyRestored === true, 'workspace reload did not restore conversation history');
  require(receipt?.reload?.filesRestored === true, 'workspace reload did not restore the same source files');
  require(receipt?.reload?.modelRestored === true, 'workspace reload did not restore the selected model');
  require(receipt?.cancel?.acknowledged === true, 'build cancellation was not acknowledged');
  require(receipt?.cancel?.stable === true, 'preview and source were not stable after cancellation');
  require(
    Number.isFinite(receipt?.timingsMs?.initialBuild) && receipt.timingsMs.initialBuild >= 0,
    'initial build timing was not recorded',
  );
  require(
    Number.isFinite(receipt?.timingsMs?.followUp) && receipt.timingsMs.followUp >= 0,
    'follow-up timing was not recorded',
  );
  if (Number(receipt?.questions?.observed || 0) > 0) {
    require(Number(receipt?.questions?.answered || 0) > 0, 'clarifying questions were not answered');
  }
  return { ok: failures.length === 0, failures };
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function cleanUrl(value) {
  const url = new URL(value);
  url.searchParams.delete('token');
  return url.toString();
}

async function saveScreenshot(page, artifactDir, name) {
  const target = path.join(artifactDir, 'screenshots', `${name}.png`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await page.screenshot({ path: target, fullPage: false });
  return path.relative(artifactDir, target);
}

export function compactResponsiveAudit(audit) {
  return {
    ok: audit.ok,
    errors: audit.errors,
    viewports: audit.viewports.map((viewport) => ({
      name: viewport.name,
      rendered: viewport.rendered,
      overflowPx: viewport.overflowPx,
      clippedControls: viewport.clippedControls?.length || 0,
      brokenImages: viewport.brokenImages?.length || 0,
      interactionTransitioned: viewport.interaction?.settled === true,
      dialogVisible: viewport.interaction?.dialogVisible === true,
    })),
    routesAudited: audit.routes.length,
    interactionTransitioned: audit.interactionSettlement?.settled === true,
  };
}

async function easyState(page) {
  const root = page.locator('.easy-mode-root');
  await root.waitFor({ state: 'visible', timeout: 30_000 });
  return root.evaluate((element) => ({
    state: element.getAttribute('data-easy-state') || '',
    outcome: element.getAttribute('data-build-outcome') || '',
    previewReady: element.getAttribute('data-preview-ready') === 'true',
    projectId: element.getAttribute('data-project-id') || '',
    modelId: element.getAttribute('data-selected-model') || '',
    messageCount: Number(element.getAttribute('data-message-count') || 0),
    userMessageCount: Number(element.getAttribute('data-user-message-count') || 0),
  }));
}

async function waitForBuildTerminal(page, timeoutMs) {
  await page.waitForFunction(() => {
    const root = document.querySelector('.easy-mode-root');
    if (!root) return false;
    const state = root.getAttribute('data-easy-state');
    const outcome = root.getAttribute('data-build-outcome');
    return (state === 'complete' && outcome === 'success')
      || (outcome && outcome !== 'success');
  }, undefined, { timeout: timeoutMs, polling: 500 });
  const terminal = await easyState(page);
  assert(terminal.state === 'complete', `Build ended outside complete state (${terminal.state || 'unknown'})`);
  assert(terminal.outcome === 'success', `Build outcome was ${terminal.outcome || 'missing'}`);
  assert(terminal.previewReady, 'Build completed without a ready preview');
  return terminal;
}

async function currentPreview(page) {
  const iframe = page.locator('iframe[title="App Preview"]');
  await iframe.waitFor({ state: 'visible', timeout: 60_000 });
  const src = await iframe.getAttribute('src');
  assert(src, 'Completed workspace iframe has no src');
  const handle = await iframe.elementHandle();
  const frame = await handle?.contentFrame();
  assert(frame, 'Completed workspace iframe has no browser frame');
  await frame.waitForLoadState('domcontentloaded');
  await frame.locator('body').waitFor({ state: 'visible', timeout: 30_000 });
  return { frame, previewUrl: new URL(src, page.url()).toString() };
}

async function requirePrimaryInteraction(frame, label) {
  const result = await exerciseNamedInteraction(frame, label, {
    requireDialog: true,
    timeoutMs: 20_000,
  });
  assert(result.settled, `Primary action "${label}" opened no stable interactive state`);
  assert(result.dialogVisible, `Primary action "${label}" did not open its requested dialog`);
  return captureInteractionState(frame);
}

async function markerVisibleAfterWorkspaceDeviceSwitch(page, deviceName, marker) {
  await page.getByRole('button', { name: deviceName, exact: true }).click();
  await page.waitForTimeout(250);
  const preview = await currentPreview(page);
  if (await findVisibleTextThroughSafeNavigation(preview.frame, marker)) return true;

  const menu = preview.frame.getByRole('button', {
    name: /^(?:open|toggle) (?:the )?(?:navigation )?menu$/i,
  }).first();
  if (!await menu.isVisible().catch(() => false)) return false;
  await menu.click({ timeout: 2_000 });
  return findVisibleTextThroughSafeNavigation(preview.frame, marker);
}

async function selectStartingPoint(page, label) {
  await page.getByRole('button', { name: 'Draft options' }).click();
  await page.getByRole('button', { name: 'App type' }).click();
  await page.getByRole('button', { name: label, exact: true }).click();
}

async function selectLaunchModel(page, modelId, modelLabel) {
  const select = page.getByLabel('AI model');
  await select.waitFor({ state: 'visible', timeout: 30_000 });
  const options = await select.locator('option').evaluateAll((rows) => rows.map((option) => ({
    value: option.value,
    label: option.textContent?.trim() || '',
  })));
  assert(
    options.some((option) => option.value === modelId && option.label === modelLabel),
    `Required launch choice ${modelLabel} (${modelId}) is not available in Create`,
  );
  await select.selectOption(modelId);
}

async function sendFollowUp(page, message) {
  const input = page.locator('textarea[placeholder*="Describe changes" i]').first();
  await input.waitFor({ state: 'visible', timeout: 30_000 });
  await input.fill(message);
  await input.press('Enter');
  await page.locator('.easy-mode-root[data-easy-state="building"]').waitFor({
    state: 'visible',
    timeout: 30_000,
  });
}

export function findProjectScaffoldId(projects, projectId) {
  const project = Array.isArray(projects)
    ? projects.find((entry) => [entry?.id, entry?.projectId, entry?.uuid].includes(projectId))
    : null;
  return project?.scaffoldId || project?.metadata?.scaffoldId || null;
}

async function projectScaffoldId(page, baseUrl, projectId) {
  const projectsUrl = new URL('/api/projects', baseUrl).toString();
  const projects = await page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw new Error(`Project listing failed with HTTP ${response.status}`);
    const body = await response.json();
    return Array.isArray(body?.projects) ? body.projects : [];
  }, projectsUrl);
  return findProjectScaffoldId(projects, projectId);
}

async function projectSourceFingerprint(page, baseUrl, projectId, marker = '') {
  const filesUrl = new URL(`/api/project/${encodeURIComponent(projectId)}/files`, baseUrl).toString();
  const fileRows = await page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) throw new Error(`Project file listing failed with HTTP ${response.status}`);
    const body = await response.json();
    return Array.isArray(body?.files) ? body.files : [];
  }, filesUrl);
  const sourcePaths = fileRows
    .map((entry) => String(entry?.path || ''))
    .filter(Boolean)
    .filter((filePath) => !filePath.split('/').some((part) => (
      part.startsWith('.')
      || ['node_modules', 'dist', 'build', 'out', 'coverage'].includes(part)
    )))
    .filter((filePath) => (
      /\.(?:[cm]?[jt]sx?|svelte|vue|html|css|scss|sass|less|json|md)$/i.test(filePath)
      || /(?:^|\/)(?:next|vite|svelte|tailwind|postcss)\.config\.[^.]+$/i.test(filePath)
    ))
    .sort();
  assert(sourcePaths.length > 0, 'Project source fingerprint found no source files');

  const rows = [];
  for (const filePath of sourcePaths) {
    const readUrl = new URL(`/api/project/${encodeURIComponent(projectId)}/read-file`, baseUrl);
    readUrl.searchParams.set('path', filePath);
    const content = await page.evaluate(async (url) => {
      const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error(`Project source read failed with HTTP ${response.status}`);
      return response.text();
    }, readUrl.toString());
    rows.push({ filePath, content });
  }

  const digest = crypto.createHash('sha256');
  for (const row of rows) {
    digest.update(row.filePath);
    digest.update('\0');
    digest.update(row.content);
    digest.update('\0');
  }
  return {
    sha256: digest.digest('hex'),
    fileCount: rows.length,
    markerPresent: marker ? rows.some((row) => row.content.includes(marker)) : false,
  };
}

function installSocketReceipt(page, receipt) {
  page.on('websocket', (socket) => {
    socket.on('framereceived', (event) => {
      try {
        const body = JSON.parse(String(event.payload));
        if (body?.type === 'interactive-questions') receipt.questions.observed += 1;
      } catch {
        // Binary and non-JSON frames carry no journey contract signal.
      }
    });
    socket.on('framesent', (event) => {
      try {
        const body = JSON.parse(String(event.payload));
        if (['questionAnswer', 'questionsAnswers', 'skipQuestions'].includes(body?.type)) {
          receipt.questions.answered += 1;
        }
      } catch {
        // Binary and non-JSON frames carry no journey contract signal.
      }
    });
  });
}

export async function runGoldenGuiJourney(options) {
  const { chromium } = await import('playwright');
  await fs.mkdir(options.artifactDir, { recursive: true });
  const qaToken = options.qaToken || (options.qaTokenFile
    ? (await fs.readFile(options.qaTokenFile, 'utf8')).trim()
    : '');
  const receipt = {
    contractVersion: 4,
    caseId: options.selectedCase.id,
    startedAt: new Date().toISOString(),
    baseOrigin: options.baseUrl,
    auth: {
      mode: options.storageStatePath ? 'storage-state' : 'qa-session',
      established: false,
      humanSession: false,
    },
    questions: { observed: 0, answered: 0 },
    scaffoldPreviewObserved: false,
    primaryInteraction: {
      label: options.selectedCase.primaryAction,
      expected: 'visible-dialog',
      transitioned: false,
    },
    primaryWorkflow: {
      verified: false,
      actions: [],
      deviceRoundTrip: {
        mobilePersisted: false,
        desktopPersisted: false,
        verified: false,
      },
    },
    followUp: { marker: options.selectedCase.followUpMarker, verified: false },
    reload: {
      restored: false,
      historyRestored: false,
      filesRestored: false,
      modelRestored: false,
    },
    cancel: { acknowledged: false, stable: false },
    responsiveAudit: null,
    followUpAudit: null,
    launchConfiguration: {
      startingPoint: options.selectedCase.startingPoint,
      modelId: options.selectedCase.modelId,
      modelLabel: options.selectedCase.modelLabel,
      expectedScaffoldId: options.selectedCase.expectedScaffoldId,
      actualScaffoldId: null,
    },
    timingsMs: {},
    executionTimeoutMs: {
      initialBuild: options.buildTimeoutMs,
      followUp: options.followUpTimeoutMs,
    },
    screenshots: [],
    status: 'running',
  };
  const browser = await chromium.launch({ headless: options.headless });
  const context = await browser.newContext(options.storageStatePath
    ? { storageState: options.storageStatePath, viewport: { width: 1440, height: 900 } }
    : { viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  installSocketReceipt(page, receipt);

  try {
    if (!options.storageStatePath && !qaToken) {
      throw new Error('Golden GUI journey requires CODEBASE_GUI_QA_TOKEN_FILE, CODEBASE_GUI_QA_TOKEN, or CODEBASE_GUI_STORAGE_STATE');
    }
    const authUrl = new URL('/create', options.baseUrl);
    if (qaToken) authUrl.searchParams.set('token', qaToken);
    await page.goto(authUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (qaToken) {
      const cookies = await context.cookies(options.baseUrl);
      assert(cookies.some((cookie) => cookie.name === 'codebase-qa-token'), 'QA auth cookie was not established');
      assert(cookies.some((cookie) => cookie.name === 'codebase-qa-user'), 'QA user identity cookie was not established');
      await page.goto(new URL('/create', options.baseUrl).toString(), {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
    } else {
      await page.getByRole('button', { name: /^Account menu(?: for .*)?$/ }).waitFor({
        state: 'visible',
        timeout: 30_000,
      });
      receipt.auth.humanSession = true;
    }
    receipt.auth.established = true;
    await page.getByRole('heading', { name: 'What do you want to create?' }).waitFor({ timeout: 30_000 });
    await selectStartingPoint(page, options.selectedCase.startingPoint);
    await page.getByLabel('Brief').fill(options.selectedCase.prompt);
    await selectLaunchModel(page, options.selectedCase.modelId, options.selectedCase.modelLabel);
    receipt.screenshots.push(await saveScreenshot(page, options.artifactDir, 'create'));

    const initialStarted = Date.now();
    await page.getByRole('button', { name: 'Start building' }).click();
    await page.waitForURL(/\/workspace\/[0-9a-f-]+/i, { timeout: 60_000 });
    const workspaceUrl = cleanUrl(page.url());
    await page.locator('.easy-mode-root[data-easy-state="building"]').waitFor({ timeout: 60_000 });
    receipt.screenshots.push(await saveScreenshot(page, options.artifactDir, 'building'));

    const livePreview = page.getByRole('link', { name: 'Open live preview' });
    await livePreview.waitFor({ state: 'visible', timeout: Math.min(options.buildTimeoutMs, 4 * 60_000) });
    receipt.scaffoldPreviewObserved = true;
    receipt.scaffoldPreviewUrl = cleanUrl(new URL(await livePreview.getAttribute('href'), page.url()).toString());

    const initialTerminal = await waitForBuildTerminal(page, options.buildTimeoutMs);
    receipt.timingsMs.initialBuild = Date.now() - initialStarted;
    receipt.projectId = initialTerminal.projectId;
    receipt.workspaceUrl = workspaceUrl;
    receipt.launchConfiguration.actualScaffoldId = await projectScaffoldId(
      page,
      options.baseUrl,
      initialTerminal.projectId,
    );
    assert(
      receipt.launchConfiguration.actualScaffoldId === options.selectedCase.expectedScaffoldId,
      `Explicit framework request resolved to ${receipt.launchConfiguration.actualScaffoldId || 'missing scaffold'} instead of ${options.selectedCase.expectedScaffoldId}`,
    );
    const initialPreview = await currentPreview(page);
    const initialText = await initialPreview.frame.locator('body').innerText();
    assert(initialText.includes(options.selectedCase.initialMarker), `Initial preview is missing marker "${options.selectedCase.initialMarker}"`);
    await requirePrimaryInteraction(initialPreview.frame, options.selectedCase.primaryAction);
    receipt.primaryInteraction.transitioned = true;
    receipt.screenshots.push(await saveScreenshot(page, options.artifactDir, 'primary-interaction'));

    const responsiveDir = path.join(options.artifactDir, 'responsive');
    const responsiveAudit = await auditGuiPreview({
      url: initialPreview.previewUrl,
      caseId: options.selectedCase.id,
      category: 'dashboard',
      artifactDir: responsiveDir,
      timeoutMs: 30_000,
      maxRoutes: 12,
      primaryActionLabel: options.selectedCase.primaryAction,
      primaryActionRequiresDialog: true,
    });
    receipt.responsiveAudit = compactResponsiveAudit(responsiveAudit);
    assert(responsiveAudit.ok, `Responsive preview audit failed: ${responsiveAudit.errors.join('; ')}`);

    const workflowPage = await context.newPage();
    try {
      const response = await workflowPage.goto(initialPreview.previewUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      assert(response?.ok(), `Primary workflow preview returned HTTP ${response?.status() || 'failure'}`);
      await workflowPage.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
      const workflow = await exerciseSupportedPreviewInteractions(
        workflowPage,
        initialPreview.previewUrl,
        { capturePersistedMarker: true },
      );
      receipt.primaryWorkflow.actions = workflow.actions;
      assert(workflow.errors.length === 0, `Primary workflow failed: ${workflow.errors.join('; ')}`);
      assert(
        workflow.actions.some((action) => action.startsWith('primary-form-submit:')),
        `Primary action "${options.selectedCase.primaryAction}" did not submit a safe create form`,
      );
      assert(
        workflow.actions.includes('primary-reload-persisted'),
        `Primary action "${options.selectedCase.primaryAction}" did not preserve its created record after reload`,
      );
      assert(workflow.persistedMarker, 'Primary workflow did not return its persisted GUI marker');
      receipt.primaryWorkflow.deviceRoundTrip.mobilePersisted = await markerVisibleAfterWorkspaceDeviceSwitch(
        page,
        'Mobile',
        workflow.persistedMarker,
      );
      assert(
        receipt.primaryWorkflow.deviceRoundTrip.mobilePersisted,
        'Created record disappeared after switching the real workspace to Mobile',
      );
      receipt.primaryWorkflow.deviceRoundTrip.desktopPersisted = await markerVisibleAfterWorkspaceDeviceSwitch(
        page,
        'Desktop',
        workflow.persistedMarker,
      );
      assert(
        receipt.primaryWorkflow.deviceRoundTrip.desktopPersisted,
        'Created record disappeared after switching the real workspace back to Desktop',
      );
      receipt.primaryWorkflow.deviceRoundTrip.verified = true;
      receipt.primaryWorkflow.verified = true;
    } finally {
      await workflowPage.close().catch(() => {});
    }

    const followUpStarted = Date.now();
    await sendFollowUp(page, options.selectedCase.followUp);
    await waitForBuildTerminal(page, options.followUpTimeoutMs);
    receipt.timingsMs.followUp = Date.now() - followUpStarted;
    const followedUpPreview = await currentPreview(page);
    await followedUpPreview.frame.getByText(options.selectedCase.followUpMarker, { exact: true }).first()
      .waitFor({ state: 'visible', timeout: 30_000 });
    receipt.followUp.verified = true;
    receipt.screenshots.push(await saveScreenshot(page, options.artifactDir, 'follow-up'));
    const followUpResponsiveAudit = await auditGuiPreview({
      url: followedUpPreview.previewUrl,
      caseId: `${options.selectedCase.id}-follow-up`,
      category: 'dashboard',
      artifactDir: path.join(options.artifactDir, 'follow-up-responsive'),
      timeoutMs: 30_000,
      maxRoutes: 12,
      primaryActionLabel: options.selectedCase.primaryAction,
      primaryActionRequiresDialog: true,
    });
    receipt.followUpAudit = compactResponsiveAudit(followUpResponsiveAudit);
    assert(
      followUpResponsiveAudit.ok,
      `Follow-up responsive preview audit failed: ${followUpResponsiveAudit.errors.join('; ')}`,
    );
    const beforeReload = await easyState(page);
    assert(beforeReload.modelId === options.selectedCase.modelId, `Workspace model changed to ${beforeReload.modelId || 'missing'} before reload`);
    const sourceBeforeReload = await projectSourceFingerprint(
      page,
      options.baseUrl,
      initialTerminal.projectId,
      options.selectedCase.followUpMarker,
    );
    assert(sourceBeforeReload.markerPresent, 'Follow-up marker is visible but missing from project source');

    const reloadStarted = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
    const restored = await waitForBuildTerminal(page, 90_000);
    assert(restored.projectId === initialTerminal.projectId, 'Reload restored a different project');
    await page.waitForFunction(({ modelId, messageCount, userMessageCount }) => {
      const root = document.querySelector('.easy-mode-root');
      return root?.getAttribute('data-selected-model') === modelId
        && Number(root?.getAttribute('data-message-count') || 0) >= messageCount
        && Number(root?.getAttribute('data-user-message-count') || 0) >= userMessageCount;
    }, {
      modelId: options.selectedCase.modelId,
      messageCount: beforeReload.messageCount,
      userMessageCount: beforeReload.userMessageCount,
    }, { timeout: 30_000, polling: 100 });
    const restoredWorkspace = await easyState(page);
    assert(restoredWorkspace.modelId === options.selectedCase.modelId, 'Reload did not restore the selected model');
    assert(restoredWorkspace.userMessageCount >= beforeReload.userMessageCount, 'Reload lost user conversation history');
    assert(restoredWorkspace.messageCount >= beforeReload.messageCount, 'Reload lost workspace message history');
    const restoredPreview = await currentPreview(page);
    await restoredPreview.frame.getByText(options.selectedCase.followUpMarker, { exact: true }).first()
      .waitFor({ state: 'visible', timeout: 30_000 });
    const sourceAfterReload = await projectSourceFingerprint(
      page,
      options.baseUrl,
      initialTerminal.projectId,
      options.selectedCase.followUpMarker,
    );
    assert(sourceAfterReload.sha256 === sourceBeforeReload.sha256, 'Reload restored different project files');
    assert(sourceAfterReload.markerPresent, 'Reloaded project files lost the follow-up marker');
    receipt.timingsMs.reloadRestore = Date.now() - reloadStarted;
    receipt.reload.restored = true;
    receipt.reload.historyRestored = true;
    receipt.reload.filesRestored = true;
    receipt.reload.modelRestored = true;

    const cancelledPrompt = `Add a footer with the exact text "${options.selectedCase.cancelledMarker}" and make no other changes.`;
    await sendFollowUp(page, cancelledPrompt);
    const cancelStarted = Date.now();
    await page.getByRole('button', { name: /^Stop(?: build)?$/ }).click();
    await page.waitForFunction(() => {
      const root = document.querySelector('.easy-mode-root');
      return root?.getAttribute('data-build-outcome') === 'aborted'
        && root?.getAttribute('data-easy-state') !== 'building';
    }, undefined, { timeout: 30_000, polling: 100 });
    receipt.timingsMs.cancelAcknowledge = Date.now() - cancelStarted;
    receipt.cancel.acknowledged = true;
    const afterCancelPreview = await currentPreview(page);
    const afterCancel = await captureInteractionState(afterCancelPreview.frame);
    const sourceAfterCancel = await projectSourceFingerprint(
      page,
      options.baseUrl,
      initialTerminal.projectId,
      options.selectedCase.cancelledMarker,
    );
    assert(!afterCancel.text.includes(options.selectedCase.cancelledMarker), 'Cancelled change appeared before cancellation settled');
    assert(!sourceAfterCancel.markerPresent, 'Cancelled marker was written to project source before cancellation settled');
    await page.waitForTimeout(options.cancelSettleMs);
    const finalState = await easyState(page);
    assert(finalState.outcome === 'aborted', `Cancelled build later changed outcome to ${finalState.outcome || 'missing'}`);
    assert(finalState.state !== 'building', 'Cancelled build returned to building state');
    const stablePreview = await currentPreview(page);
    const stable = await captureInteractionState(stablePreview.frame);
    const stableSource = await projectSourceFingerprint(
      page,
      options.baseUrl,
      initialTerminal.projectId,
      options.selectedCase.cancelledMarker,
    );
    assert(stable.signature === afterCancel.signature, 'Preview mutated after cancellation acknowledgement');
    assert(stableSource.sha256 === sourceAfterCancel.sha256, 'Project source mutated after cancellation acknowledgement');
    assert(!stable.text.includes(options.selectedCase.cancelledMarker), 'Cancelled mutation appeared after acknowledgement');
    assert(!stableSource.markerPresent, 'Cancelled marker appeared in project source after acknowledgement');
    receipt.cancel.sourceFileCount = stableSource.fileCount;
    receipt.cancel.sourceSha256 = stableSource.sha256;
    receipt.cancel.stable = true;
    receipt.screenshots.push(await saveScreenshot(page, options.artifactDir, 'cancelled'));

    const validation = validateGoldenJourneyReceipt(receipt);
    assert(validation.ok, `Golden journey contract failed: ${validation.failures.join('; ')}`);
    receipt.status = 'passed';
    receipt.completedAt = new Date().toISOString();
    return receipt;
  } catch (error) {
    receipt.status = 'failed';
    receipt.completedAt = new Date().toISOString();
    receipt.error = error?.message || String(error);
    await saveScreenshot(page, options.artifactDir, 'failure').then((value) => receipt.screenshots.push(value)).catch(() => {});
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { receipt });
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function main() {
  const options = parseGoldenJourneyArgs();
  let receipt;
  try {
    receipt = await runGoldenGuiJourney(options);
  } catch (error) {
    receipt = error?.receipt || {
      contractVersion: 1,
      caseId: options.selectedCase.id,
      status: 'failed',
      error: error?.message || String(error),
      completedAt: new Date().toISOString(),
    };
  }
  const serialized = `${JSON.stringify(receipt, null, 2)}\n`;
  await fs.mkdir(options.artifactDir, { recursive: true });
  await fs.writeFile(path.join(options.artifactDir, 'receipt.json'), serialized, { mode: 0o600 });
  const digest = crypto.createHash('sha256').update(serialized).digest('hex');
  console.log(JSON.stringify({
    caseId: receipt.caseId,
    status: receipt.status,
    receipt: path.join(options.artifactDir, 'receipt.json'),
    receiptSha256: digest,
  }));
  if (receipt.status !== 'passed') process.exitCode = 1;
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
