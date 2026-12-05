import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Named anchors rather than counted `..`: workspace sits directly under (app)
// while this page sits inside the (shell) group, so the two are at different
// depths and a single relative prefix cannot reach both.
const APP_DIR = path.resolve(__dirname, '..', '..');
const WEB_DIR = path.resolve(APP_DIR, '..', '..');
const COMPONENTS_DIR = path.join(WEB_DIR, 'components');
const WORKSPACE_COMPONENTS_DIR = path.join(APP_DIR, 'workspace', 'components');

const page = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');
const composer = fs.readFileSync(
  path.join(COMPONENTS_DIR, 'create', 'CreateComposer.tsx'),
  'utf8',
);
const optionsMenu = fs.readFileSync(
  path.join(COMPONENTS_DIR, 'create', 'CreateOptionsMenu.tsx'),
  'utf8',
);
const preview = fs.readFileSync(
  path.join(COMPONENTS_DIR, 'create', 'CreatePreview.tsx'),
  'utf8',
);
const hero = fs.readFileSync(
  path.join(COMPONENTS_DIR, 'landing', 'Hero.tsx'),
  'utf8',
);
const sidebar = fs.readFileSync(
  path.join(WORKSPACE_COMPONENTS_DIR, 'WorkspaceSidebar.tsx'),
  'utf8',
);
const easyMode = fs.readFileSync(
  path.join(WORKSPACE_COMPONENTS_DIR, 'WorkspacePage.tsx'),
  'utf8',
);

describe('Create product surface', () => {
  it('uses the approved user-facing vocabulary', () => {
    expect(page).toContain('redirect(`/workspace');
    expect(composer).toContain('Add reference');
    expect(composer).toContain("'Start building'");
    expect(optionsMenu).toContain('>Type</span>');
    expect(optionsMenu).toContain('aria-label="App type"');
    expect(optionsMenu).toContain('>Look</span>');
    expect(optionsMenu).toContain('aria-label="Look"');
    expect(`${page}${composer}${optionsMenu}`).not.toContain('Design system');
    expect(`${page}${composer}${optionsMenu}`).not.toContain('Scaffold');
  });

  it('retires the duplicate route while keeping the homepage composer', () => {
    // The shelves that used to sit under the composer are gone; Type and Look
    // live in the composer's own menu, so nothing competes with the brief.
    expect(page).not.toContain('Start with something');
    expect(page).not.toContain('Pick a look');
    expect(page).not.toContain('create-shape-grid');
    expect(page).not.toContain('create-look-grid');
    expect(page).not.toContain('<CreateComposer');
    expect(page).toContain('await searchParams');
    expect(page).toContain('params.append(name, item)');
    expect(composer).toContain('<CreateOptionsMenu');
  });

  it('gives each hidden option a panel with a preview of what it produces', () => {
    expect(optionsMenu).toContain('<CreatePreview');
    // Previews are wireframes drawn from the look's own swatches, never a
    // stock screenshot standing in for an unrelated app.
    expect(preview).toContain('look.swatches');
    expect(preview).not.toContain('next/image');
  });

  it('opens an option section on click rather than on hover', () => {
    // Hover-to-open made Look unreachable: a pointer travelling from the
    // trigger down to it crossed Type first, which swapped the panel out.
    expect(optionsMenu).not.toContain('onMouseEnter={() => setSection(');
    expect(optionsMenu).toContain("onClick={() => setSection('look')}");
  });

  it('enhances a brief through the same endpoint as the workspace composer', () => {
    expect(composer).toContain('/api/enhance-prompt');
    // The route is authed and Create is reachable signed out, so a 401 has to
    // read as "sign in", not as a raw HTTP error.
    expect(composer).toContain('response.status === 401');
    expect(composer).toContain('response.status === 429');
  });

  it('names the brief field and shows a real placeholder before JS', () => {
    // The animated example hint is aria-hidden and client-only, so the field
    // itself has to say what it is for.
    expect(composer).toContain("const BRIEF_LABEL = 'Describe the app you want to build'");
    expect(composer).toContain('aria-label={BRIEF_LABEL}');
    expect(composer).toContain("placeholder={hintReady ? '' : BRIEF_LABEL}");
    expect(composer).not.toContain('aria-label="Brief"');
  });

  it('does not offer the retired prompt library', () => {
    // Its prompts produced broken builds, so a stranger's first click must
    // not land on them.
    expect(fs.existsSync(path.join(COMPONENTS_DIR, 'create', 'CreatePromptLibrary.tsx'))).toBe(false);
    expect(optionsMenu).not.toContain('Prompt library');
    expect(composer).not.toContain('CreatePromptLibrary');
  });

  it('surfaces a committed option as a dismissible chip', () => {
    // Options behind a menu are invisible once it closes, so a non-default
    // choice has to show in the composer with a way to undo it.
    expect(composer).toContain('create-chips');
    expect(composer).toContain("chooseStartingPoint('blank')");
    expect(composer).toContain("setLookId('auto')");
  });

  it('keeps the Create heading clean and embeds the real composer on the homepage', () => {
    expect(page).not.toContain('create-kicker');
    expect(hero).toContain('<CreateComposer');
    expect(hero).toContain('testId="hero-create-composer"');
    expect(hero).not.toContain('hero-start-building');
  });

  it('offers one Build entry without a duplicate Create destination', () => {
    const buildItem = "{ icon: IconHammer, label: t('nav.build'), href: '/workspace' }";
    expect(sidebar).toContain(buildItem);
    expect(sidebar).not.toContain("href: '/create'");
    expect(sidebar).not.toContain("{ icon: IconPlus, label: 'Create'");
    expect(sidebar).not.toContain('collapsed && idx === 0');
  });

  it('renders sidebar destinations as real links so Create cannot silently no-op', () => {
    const navItem = sidebar.slice(
      sidebar.indexOf('function NavItem'),
      sidebar.indexOf('function CollapsedNavWithPreview'),
    );
    expect(navItem).toContain('component="a"');
    expect(navItem).toContain('href={href}');
    expect(navItem).toContain('window.__intentionalNavigation = true');
    expect(navItem).not.toContain('router.push');
  });

  it('keeps the unfinished Game Studio out of user-facing navigation', () => {
    for (const source of [sidebar]) {
      expect(source).not.toContain('Game Studio');
      expect(source).not.toContain('href="/studio"');
      expect(source).not.toContain("href: '/studio'");
      expect(source).not.toContain('IconDeviceGamepad2');
    }
  });

  it('keeps private briefs out of the route and auto-starts from session storage', () => {
    expect(composer).toContain('sessionStorage.setItem(createHandoffStorageKey(draftId)');
    expect(composer).not.toMatch(/params[^]*prompt:/);
    expect(easyMode).toContain('parseCreateHandoff(sessionStorage.getItem');
    expect(easyMode).toContain('handleSend(initialPrompt, initialAttachments, visibleInitialPrompt)');
    expect(easyMode).toContain("initialBuildMode: 'direct'");
    expect(easyMode).toContain("sessionStorage.removeItem(createHandoffStorageKey(createDraftId))");
  });

  it('keeps waiting actions available through question and plan handoffs', () => {
    expect(easyMode).toContain('{surfaceIsBuilding && (');
    expect(easyMode).not.toContain("ws.readyState !== WebSocket.OPEN || !isGenerating");
  });

  it('keeps the coding tools one button away from a draft', () => {
    // One workspace: files, logs, history and settings open in a drawer
    // instead of sending the draft to a second page.
    expect(easyMode).toContain('<AdvancedDrawer');
    expect(easyMode).toContain('data-testid="advanced-drawer-toggle"');
    expect(easyMode).not.toContain('switchToAdvanced');
  });

  it('lets the brief pick the model, because the handoff auto-starts the build', () => {
    // The workspace picker mounts only after the build has begun, so without a
    // choice on this side every draft ran on the workspace default.
    expect(composer).toContain('modelId: selectedModel || null');
    expect(composer).toContain('aria-label="AI model"');
    expect(composer).not.toContain('<optgroup');
    expect(composer).toContain('<option key={item.value} value={item.value} disabled={item.disabled}>');
  });

  it('applies the handed-off model before the first message is sent', () => {
    expect(easyMode).toContain("parsed?.type === 'model-changed'");
    expect(easyMode).toContain("safeSend({ type: 'set-model', modelId: pinnedModel })");
    // Auto-start has to wait on the model ack as well as the scaffold ack.
    expect(easyMode).toContain('!handoffPinnedReady || !handoffModelReady');
  });

  it('omits a scaffold param when the starting point pins nothing', () => {
    // A present scaffold is treated as a hard pin. Blank and briefs with an
    // explicit frontend technology must send none so the backend can resolve
    // the user's actual request.
    expect(composer).toContain('resolveCreateStartingPointPin(trimmedBrief, startingPointId)');
    expect(composer).toContain('if (scaffoldId) {');
    expect(composer).not.toContain('scaffold: selectedStartingPoint.scaffoldId');
  });

  it('keeps the marketing hero to one call to action', () => {
    expect(hero).toContain('showModelPicker={false}');
    expect(hero).toContain('showSuggestions={false}');
  });
});
