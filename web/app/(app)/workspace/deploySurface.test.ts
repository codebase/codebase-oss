import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const WORKSPACE_DIR = path.resolve(__dirname);
const COMPONENTS_DIR = path.join(WORKSPACE_DIR, 'components');
const BACKEND_DIR = path.resolve(WORKSPACE_DIR, '..', '..', '..', 'backend');

describe('workspace deploy surface', () => {
  it('renders deployment for ordinary projects, not only Base apps', () => {
    const body = readFileSync(path.join(COMPONENTS_DIR, 'WorkspacePage.tsx'), 'utf8');
    const source = ts.createSourceFile('WorkspacePage.tsx', body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const controls: ts.JsxSelfClosingElement[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === 'DeployButton') controls.push(node);
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(controls).toHaveLength(1);
    const control = controls[0];
    if (!control) throw new Error('Workspace deployment control is missing');
    expect(control.getText(source)).toContain('baseMode={baseMode}');
    for (let parent: ts.Node | undefined = control.parent; parent; parent = parent.parent) {
      if (ts.isConditionalExpression(parent)) {
        expect(parent.condition.getText(source)).not.toBe('baseMode');
      }
      if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        expect(parent.left.getText(source)).not.toBe('baseMode');
      }
    }
  });

  it('surfaces the first-party Codebase deploy target in the workspace menu', () => {
    const body = readFileSync(path.join(COMPONENTS_DIR, 'DeployButton.tsx'), 'utf8');

    expect(body).toMatch(/type Provider = 'vercel' \| 'netlify' \| 'codebase'/);
    expect(body).toMatch(/set\.add\('codebase'\)/);
    expect(body).toMatch(/data-testid="deploy-codebase"/);
    expect(body).toMatch(/>Codebase</);
  });

  it('gates deploy targets by live billing state', () => {
    const body = readFileSync(path.join(COMPONENTS_DIR, 'DeployButton.tsx'), 'utf8');

    expect(body).toMatch(/api\.accountSettings\.get/);
    expect(body).toMatch(/billing\?\.billingStatus === 'active'/);
    expect(body).toMatch(/billing\.planId !== 'free'/);
    // A plan gate explains itself, then offers /pricing (product audit B1);
    // an anonymous visitor is asked to sign in instead.
    expect(body).toMatch(/Deploy is on paid plans/);
    expect(body).toMatch(/deployGate\(\{ anonymous: !canReadConnections, qaReady, billingReady, paidFeaturesAllowed \}\)/);
    expect(body).toMatch(/setAuthModalReason\('deploy-requires-auth'\)/);
    expect(body).toMatch(/router\.push\('\/pricing'\)/);
  });

  it('treats Codebase deploys as first-party and skips the OAuth connect gate', () => {
    const body = readFileSync(path.join(COMPONENTS_DIR, 'DeployModal.tsx'), 'utf8');

    expect(body).toMatch(/type Provider = 'vercel' \| 'netlify' \| 'codebase'/);
    expect(body).toMatch(/codebase: 'Codebase'/);
    expect(body).toMatch(/const requiresConnection = provider !== 'codebase' && !connected/);
    expect(body).toMatch(/if \(provider === 'codebase'\) return;/);
  });

  it('does not issue the token-bound connection query for anonymous workspaces', () => {
    const body = readFileSync(path.join(COMPONENTS_DIR, 'DeployButton.tsx'), 'utf8');

    expect(body).toMatch(/const canReadConnections = !isAnonymousUser\(userId\)/);
    expect(body).toMatch(/canReadConnections \? \{\} : 'skip'/);
  });

  it('stays wired to the backend codebase deploy provider', () => {
    const body = readFileSync(path.join(BACKEND_DIR, 'routes', 'deploy.js'), 'utf8');

    // Codebase publishes start a background job and are polled from its row.
    expect(body).toMatch(/if \(provider === 'codebase'\) \{\s*const started = await startCodebasePublish\(/);
    expect(body).toContain("pollBase: '/api/deploy/codebase'");
    expect(body).toMatch(/codebase:\s*pollCodebase/);
  });

  it('gives Base mode a direct first-party publish and Base.dev handoff', () => {
    const button = readFileSync(path.join(COMPONENTS_DIR, 'DeployButton.tsx'), 'utf8');
    const modal = readFileSync(path.join(COMPONENTS_DIR, 'DeployModal.tsx'), 'utf8');
    const easy = readFileSync(path.join(COMPONENTS_DIR, 'WorkspacePage.tsx'), 'utf8');

    expect(button).toContain('data-testid="publish-base"');
    expect(button).toContain("setOpen('codebase')");
    expect(modal).toContain('Continue on Base.dev');
    expect(modal).toContain('https://base.dev');
    expect(modal).toContain('Base Mainnet');
    expect(modal).toContain('Building and publishing for Base Mainnet');
    expect(easy).toContain('<DeployButton');
    expect(easy).toContain('baseMode');
  });
});
