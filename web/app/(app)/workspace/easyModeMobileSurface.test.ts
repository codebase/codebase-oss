import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKSPACE_DIR = path.resolve(__dirname);
const read = (relativePath: string) => readFileSync(path.join(WORKSPACE_DIR, relativePath), 'utf8');

describe('Easy Mode mobile interaction contracts', () => {
  it('keeps a terminal failure visible when a prior preview remains mounted', () => {
    const page = read('components/WorkspacePage.tsx');

    // The kept preview gets the compact failure panel: the cause, and a
    // retry/edit path, above the last working version.
    expect(page).toMatch(/shouldTerminateEasyBuild\(buildOutcome\) && !\(buildOutcome === 'rolled-back' && preservedAttempt\) && \(\s*<BuildFailurePanel\s+compact/);
    // A rolled-back follow-up whose attempt was saved gets the keep/diff card instead.
    expect(page).toMatch(/buildOutcome === 'rolled-back' && preservedAttempt && \(\s*<PreservedAttemptCard/);
    expect(page).toContain("safeSend({ type: 'attempt-diff', ref })");
    expect(page).toContain("safeSend({ type: 'restore-attempt', ref })");
    expect(page).toContain('onRetry={retryPrompt ? () => handleFollowUp(retryPrompt) : undefined}');
  });

  it('keeps successful terminal state visible above the accepted preview', () => {
    const page = read('components/WorkspacePage.tsx');

    expect(page).toContain('data-testid="easy-build-terminal-status"');
    expect(page).toMatch(/role="status"\s+aria-live="polite"\s+data-testid="easy-build-terminal-status"/);
    expect(page).toContain("getBuildTerminalLabel(buildOutcome, buildCompleted) || t('completionCard.ready')");
    expect(page).toContain("appName || t('easy.yourApp')");
  });

  it('keeps touch tooltips from intercepting prompt-bar actions', () => {
    const source = read('components/CenteredPromptBar.tsx');

    expect(source).toMatch(/useMediaQuery\("\(max-width: 48em\)"\)/);
    expect(source.match(/disabled=\{isCompact\}/g)).toHaveLength(3);
    expect(source).toMatch(/className="easy-model-label"/);
    expect(source).toMatch(/isCompact \? \(/);
    expect(source).toMatch(/<select\s+aria-label=\{t\("selectAiModel"\)\}/);
    expect(source).not.toContain('<optgroup');
    expect(source).toContain('<option key={item.value} value={item.value} disabled={item.disabled}>');
  });

  it('surfaces prompt enhancement feedback in the primary composer', () => {
    const source = read('components/CenteredPromptBar.tsx');

    expect(source).toMatch(/\{enhanceError && \(/);
    expect(source).toMatch(/role="status"/);
    expect(source).toMatch(/aria-live="polite"/);
  });

  it('clears prior task and log state before a follow-up build', () => {
    const page = read('components/WorkspacePage.tsx');
    const tasks = read('hooks/useBuildTasks.ts');

    expect(tasks).toMatch(/const resetTasks = useCallback/);
    expect(tasks).toMatch(/resetTasks,/);
    expect(page).toMatch(/setShowBuildDetails\(false\)/);
    expect(page.match(/resetTasks\(\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('does not celebrate an already-completed build again after reload', () => {
    const page = read('components/WorkspacePage.tsx');

    expect(page).toMatch(
      /!completionToastRef\.current && everBuiltRef\.current && machine\.buildStartedAt > 0/,
    );
  });

  it('only dismisses the build-notification offer after persistence succeeds', () => {
    const page = read('components/WorkspacePage.tsx');

    expect(page).toMatch(/const saved = await setBuildNotifyPref\(yes\)/);
    expect(page).toMatch(/if \(!saved\) \{\s*setNotifyPref\(undefined\)/);
    expect(page).toMatch(/We will email the address on your account when this build finishes/);
    expect(page.match(/disabled=\{notifySaving\}/g)).toHaveLength(2);
  });

  it('does not label an active easy-mode build as waiting when no task list exists', () => {
    const page = read('components/WorkspacePage.tsx');

    expect(page.match(/t\('easy\.waitingForActivity'\)/g)).toHaveLength(1);
    expect(page).toMatch(/\{displayTasks\.length > 0 && \(/);
  });

  it('routes Stop through the reconnect-safe sender without a stale socket guard', () => {
    const page = read('components/WorkspacePage.tsx');
    const stopHandler = page.slice(
      page.indexOf('const handleStopBuild'),
      page.indexOf('// ─── Follow-up', page.indexOf('const handleStopBuild')),
    );

    expect(stopHandler).toMatch(/safeSend\(\{ type: 'stop' \}\)/);
    expect(stopHandler).not.toMatch(/ws\.readyState/);
    expect(stopHandler).toMatch(/setBuildOutcome\('aborted'\)/);
    expect(stopHandler).toMatch(/dispatchMachine\(\{ type: 'BUILD_TERMINATED', hasPreview: !!iframeSrc \}\)/);
  });

  it('publishes Easy Mode build state to the shared app shell', () => {
    const page = read('components/WorkspacePage.tsx');

    expect(page).toMatch(/import \{ useActiveBuildSync \} from '\.\.\/hooks\/useActiveBuildSync'/);
    expect(page).toMatch(/useActiveBuildSync\(\{\s*projectUuid: urlProjectUuid,/);
    expect(page).toMatch(/isGenerating: surfaceIsBuilding/);
    // Once the app is announced servable the chip says so instead of the last step.
    expect(page).toMatch(/buildOutcome,\s*step: previewReadyEarly \? 'Ready — still polishing' : currentProgressStep,/);
  });

  it('keeps Stop available across internal pipeline handoffs', () => {
    const page = read('components/WorkspacePage.tsx');

    expect(page).not.toMatch(/dispatchMachine\(\{ type: 'BUILD_ABORTED'/);
    expect(page).toMatch(/Only explicit terminal events or\s*\/\/ the stall guard below may leave the building surface/);
    expect(page).toMatch(/<LiveStatusLine\s*active=\{surfaceIsBuilding\}/);
  });

  it('shows the scaffold live preview during generation without unlocking terminal actions', () => {
    const page = read('components/WorkspacePage.tsx');
    const buildingSurfaceStart = page.indexOf('{surfaceIsBuilding && !liveDraftVisible && (');
    expect(buildingSurfaceStart).toBeGreaterThan(-1);
    const buildingSurface = page.slice(
      buildingSurfaceStart,
      page.indexOf('Play while it builds'),
    );

    expect(page).toMatch(
      /const liveDraftVisible = surfaceIsBuilding && Boolean\(iframeSrc\) && !showBuildActivity/,
    );
    expect(page).toMatch(/\(easySurface === 'complete' \|\| liveDraftVisible\) && iframeSrc/);
    expect(page).toContain('data-testid="easy-live-draft-status"');
    expect(page).toContain("<strong>{previewReadyEarly ? 'Ready — still polishing' : 'Current preview'}</strong>");
    // Stop would roll a delivered app back with the rest of the turn.
    expect(page).toMatch(/\{!previewReadyEarly && \(\s*<button[\s\S]*?onClick=\{handleStopBuild\}[\s\S]*?Stop\s*<\/button>\s*\)\}/);
    expect(page).toMatch(/onClick=\{\(\) => setShowBuildActivity\(true\)\}/);
    expect(buildingSurface).toMatch(/onClick=\{\(\) => setShowBuildActivity\(false\)\}/);
    expect(buildingSurface).toMatch(/Current preview/);
    expect(page).not.toMatch(/Starter preview stable - custom preview opens after checks/);
    expect(page).toMatch(/waitForPreviewStartup\(\{[\s\S]*probe: previewStartupProbe\(\{ previewUrl: devServerUrl \}\),[\s\S]*signal: controller\.signal/);
    expect(page).toContain('data-testid="easy-preview-starting"');
    expect(page).toContain('Starting preview…');
    // An exhausted startup budget ends in a terminal state with Retry, not
    // an endless "Starting preview…".
    expect(page).toMatch(/if \(!ready\) \{\s*setLivePreviewStartupFailed\(true\);/);
    expect(page).toMatch(/liveDraftVisible && livePreviewStartupFailed \?/);
    expect(page).toContain('data-testid="easy-preview-start-failed"');
    expect(page).toMatch(/data-testid="easy-preview-start-retry"\s*onClick=\{\(\) => setPreviewStartupAttempt/);
    expect(page).toMatch(/\[devServerUrl, liveDraftVisible, previewStartupAttempt, setPreviewRefreshKey\]/);
    expect(page).toMatch(/!liveDraftVisible \|\| livePreviewStartupReady/);
    expect(page).toMatch(/setLiveRootPreviewPending\(true\)[\s\S]*previewStartupProbe\(\{ previewUrl: devServerUrl, path: liveRootFile\.path \}\)/);
    expect(page).toMatch(/rootPreviewRefreshedRef\.current = true;[\s\S]*setLiveRootPreviewPending\(false\)/);
    expect(page).toContain('data-testid="easy-preview-updating"');
    expect(page).toContain('Updating preview…');

    // A draft can be viewed and refreshed, but publish/edit/download/follow-up
    // controls remain available only after the terminal gate accepts it.
    expect(page).toMatch(/\{!liveDraftVisible && \(\s*<>\s*<VisualEditToolbar/);
    expect(page).toMatch(/\{!desktopWorkspace && !liveDraftVisible && \(\s*<div[^>]+justifyContent: 'center'/);
    expect(page).toMatch(/active=\{!liveDraftVisible && visualEdit\.mode === 'comment'\}/);
    expect(page).toMatch(/active=\{!liveDraftVisible && visualEdit\.mode === 'draw'\}/);
  });

  it('remounts the preview after a device viewport change', () => {
    const page = read('components/WorkspacePage.tsx');
    const styles = read('../../../styles/easy-mode.css');

    expect(page).toMatch(/const handlePreviewViewportChange = useCallback/);
    expect(page).toContain('if (viewport === previewViewport) return;');
    expect(page).toMatch(
      /setPreviewViewport\(viewport\);[\s\S]*setPreviewRefreshKey\(key => key \+ 1\)/,
    );
    expect(page).toMatch(/onClick=\{\(\) => handlePreviewViewportChange\(vp\)\}/);
    expect(styles).toMatch(/\.easy-preview-mobile\s*\{[\s\S]*?width:\s*375px/);
    expect(styles).not.toMatch(/\.easy-preview-frame\s*\{[\s\S]*?transition:\s*width/);
  });

  it('never renders the Create hero while a project session is restoring', () => {
    const page = read('components/WorkspacePage.tsx');
    const socket = read('hooks/useWebSocket.ts');

    expect(page).toMatch(/const easySurface = resolveEasySurface\(/);
    expect(page).toMatch(/isWorkspaceRestorePending\(\{[\s\S]*snapshotSessionId: restoredSessionId/);
    expect(page).toMatch(/easySurface === 'restoring'/);
    expect(page).toMatch(/!showStoppedState && easySurface === 'idle'/);
    expect(page).not.toMatch(/easyState === 'complete' && \(!iframeSrc \|\| previewIsBuilding \|\| isGenerating\)/);
    expect(socket).toMatch(/\bconnectedSessionId = sessionIdRef\.current/);
    expect(socket).toMatch(/setRestoredSessionId\([\s\S]*connectedSessionId \|\| null/);
    // Reload retries the snapshot and the preview in place.
    expect(page).toMatch(/<Button size="xs" onClick=\{retryRestore\}>Reload<\/Button>/);
    expect(page).toMatch(/const retryRestore = useCallback\([\s\S]*reloadPreview\(\);[\s\S]*reconnectWs\(\);/);
  });

  it('clears stale completion synchronously when a new request starts', () => {
    const page = read('components/WorkspacePage.tsx');
    const sendHandler = page.slice(
      page.indexOf('const handleSend'),
      page.indexOf('const handleUsePlanMarkdown'),
    );
    const planStart = page.indexOf('const handleUsePlanMarkdown');
    const planHandler = page.slice(
      planStart,
      page.indexOf('// ─── Curated handoff', planStart),
    );
    const followUpStart = page.indexOf('const handleFollowUp');
    const followUpHandler = page.slice(
      followUpStart,
      page.indexOf('// ─── Download ZIP', followUpStart),
    );

    for (const handler of [sendHandler, planHandler, followUpHandler]) {
      expect(handler).toMatch(/setBuildCompleted\(false\);\s*setBuildOutcome\(null\)/);
      expect(handler).toMatch(/dispatchMachine\(\{ type: 'BUILD_STARTED'/);
    }
  });

  it('starts first builds and template Quick Builds directly without invisible auto-decisions', () => {
    const easy = read('components/WorkspacePage.tsx');
    const easySend = easy.slice(
      easy.indexOf('const handleSend'),
      easy.indexOf('const handleUsePlanMarkdown'),
    );
    const quickBuildStart = easy.indexOf('// ─── /templates handoff');
    const quickBuild = easy.slice(quickBuildStart, easy.indexOf('const handleStopBuild', quickBuildStart));

    expect(quickBuildStart).toBeGreaterThan(-1);
    expect(easySend).toMatch(/initialBuildMode: 'direct'/);
    // Quick Build goes through the same sender, so it inherits the direct mode.
    expect(quickBuild).toMatch(/handleSend\(templateQuickBuild\)/);
    expect(quickBuild).toMatch(/localStorage\.removeItem\('codebase_quick_build'\)/);
  });

  it('covers the scaffold starter with the building state during a first build only', () => {
    const page = read('components/WorkspacePage.tsx');
    const frame = page.slice(page.indexOf('{/* Preview frame */}'), page.indexOf('<CommentOverlay'));

    expect(frame).toMatch(/\{showFirstBuildOverlay && \(\s*<FirstBuildOverlay/);
    expect(frame).toContain('currentAction={liveBuildAction}');
    expect(frame).toContain('onShowActivity={() => setShowBuildActivity(true)}');
    expect(page).toMatch(/shouldShowFirstBuildOverlay\(\{\s*liveDraftVisible,\s*followUp: buildIsFollowUp,\s*liveRootRefreshed,\s*previewReadyEarly,\s*previewContentStarted,\s*\}\)/);
    // The overlay leaves once the live root remounts with build output, or
    // once a static preview's served root is first written.
    expect(page).toMatch(/rootPreviewRefreshedRef\.current = true;\s*setLiveRootRefreshed\(true\);/);

    const css = readFileSync(path.resolve(WORKSPACE_DIR, '../../../styles/easy-mode.css'), 'utf8');
    expect(css).toMatch(/\.first-build-orb \{\s*zoom: 0\.72;/);
  });

  it('fits the preview toolbar on a 390px phone', () => {
    // GUI audit 2026-09-30: at 390px the toolbar row was clipped at the right.
    const css = readFileSync(path.resolve(WORKSPACE_DIR, '../../../styles/easy-mode.css'), 'utf8');
    const phoneBlocks = [...css.matchAll(/@media \(max-width: 480px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
    const phone = phoneBlocks.join('\n');

    // Device toggles and the URL pill do nothing on a phone (every preview
    // width clamps to the screen), so they give their room to the actions.
    expect(phone).toMatch(/\.easy-viewport-toggles,\s*\.easy-preview-url-bar,\s*\.easy-viewport-brand\s*\{\s*display: none;/);
    // Whatever remains wraps instead of running off the right edge.
    expect(phone).toMatch(/\.easy-viewport-toolbar \{[^}]*flex-wrap: wrap;[^}]*width: calc\(100vw - 24px\);/);
  });

  it('offers quality notes after a passing build, and only acts when asked', () => {
    const page = read('components/WorkspacePage.tsx');
    const fix = page.slice(page.indexOf('const handleFixQualityNotes'), page.indexOf('const handleDismissQualityNotes'));

    expect(page).toMatch(/\{qualityNotes && easySurface === 'complete' && \(\s*<QualityNotesCard/);
    expect(fix).toMatch(/safeSend\(\{ type: 'fix-quality-notes', noteIds \}\)/);
    expect(fix).toMatch(/dispatchMachine\(\{ type: 'BUILD_STARTED'/);
    expect(page).toMatch(/queueSend\(\{ type: 'dismiss-quality-notes' \}\)/);
  });
});
