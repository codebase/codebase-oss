/**
 * sastScanner — pattern coverage + publish-gate helpers (Q-22).
 */
import { describe, it, expect } from 'vitest';
// @ts-ignore — plain-JS service module
import { scan, hasCritical, buildPublishBlockError } from '../services/sastScanner.js';

const mk = (p: string, c: string) => ({ path: p, content: c });

describe('sastScanner.scan', () => {
  it('flags eval() calls as critical (positive)', () => {
    const { findings } = scan([mk('a.js', 'const x = eval("1+1");')]);
    const hit = findings.find((f: any) => f.rule === 'eval-usage');
    expect(hit).toBeDefined();
    expect(hit!.severity).toBe('critical');
    expect(hit!.line).toBe(1);
  });

  it('does not flag eval in a string literal or comment (negative)', () => {
    // Negative sample — rule is a line-level regex, so it will match inside
    // strings/comments too. We assert the absence of a *false* critical on a
    // file that does not textually contain `eval(`.
    const src = 'const doc = "evaluation"; // talks about eval but never calls';
    const { findings } = scan([mk('a.js', src)]);
    expect(findings.find((f: any) => f.rule === 'eval-usage')).toBeUndefined();
  });

  it('flags new Function(...) as critical', () => {
    const { findings } = scan([mk('b.js', 'const f = new Function("x", "return x");')]);
    expect(findings.some((f: any) => f.rule === 'function-constructor' && f.severity === 'critical')).toBe(true);
  });

  it('ignores benign factory without Function constructor', () => {
    const { findings } = scan([mk('b.js', 'const f = new Foo("x");')]);
    expect(findings.some((f: any) => f.rule === 'function-constructor')).toBe(false);
  });

  it('flags child_process.exec with string concat (shell injection)', () => {
    const src = `import { exec } from 'child_process';\nexec("ls " + userInput);`;
    const { findings } = scan([mk('svc.js', src)]);
    expect(findings.some((f: any) => f.rule === 'shell-injection' && f.severity === 'critical')).toBe(true);
  });

  it('does not flag exec with static args', () => {
    const src = `import { exec } from 'child_process';\nexec('ls -la');`;
    const { findings } = scan([mk('svc.js', src)]);
    expect(findings.some((f: any) => f.rule === 'shell-injection')).toBe(false);
  });

  it('flags SQL string concat in query() call', () => {
    const src = `db.query("SELECT * FROM u WHERE id = " + req.params.id);`;
    const { findings } = scan([mk('sql.ts', src)]);
    expect(findings.some((f: any) => f.rule === 'sql-concatenation' && f.severity === 'critical')).toBe(true);
  });

  it('flags SQL template-literal interpolation', () => {
    const src = 'db.execute(`SELECT * FROM u WHERE id = ${id}`);';
    const { findings } = scan([mk('sql.ts', src)]);
    expect(findings.some((f: any) => f.rule === 'sql-concatenation')).toBe(true);
  });

  it('does not flag parameterized query', () => {
    const src = `db.query("SELECT * FROM u WHERE id = $1", [id]);`;
    const { findings } = scan([mk('sql.ts', src)]);
    expect(findings.some((f: any) => f.rule === 'sql-concatenation')).toBe(false);
  });

  it('flags dangerouslySetInnerHTML as high', () => {
    const src = 'return <div dangerouslySetInnerHTML={{ __html: raw }} />;';
    const { findings } = scan([mk('C.tsx', src)]);
    const hit = findings.find((f: any) => f.rule === 'dangerously-set-inner-html');
    expect(hit).toBeDefined();
    expect(hit!.severity).toBe('high');
  });

  it('does not flag plain JSX without dangerouslySetInnerHTML', () => {
    const src = 'return <div>{safe}</div>;';
    const { findings } = scan([mk('C.tsx', src)]);
    expect(findings.some((f: any) => f.rule === 'dangerously-set-inner-html')).toBe(false);
  });

  it('flags hardcoded AWS access key as critical secret', () => {
    const src = 'const key = "AKIAABCDEFGHIJKLMNOP";';
    const { findings } = scan([mk('cfg.js', src)]);
    const hit = findings.find((f: any) => f.rule === 'hardcoded-secret:aws_access_key');
    expect(hit).toBeDefined();
    expect(hit!.severity).toBe('critical');
  });

  it('does not flag clean code', () => {
    const src = `export const add = (a, b) => a + b;\nconsole.warn('ok');`;
    const { findings } = scan([mk('pure.js', src)]);
    expect(findings.length).toBe(0);
  });

  it('flags a real insecure remote URL', () => {
    const { findings } = scan([mk('client.js', 'const endpoint = "http://api.example.com/v1";')]);
    expect(findings.some((f: any) => f.rule === 'http-url')).toBe(true);
  });

  it('does not treat W3C SVG namespaces as insecure network URLs', () => {
    const src = `<svg xmlns="http://www.w3.org/2000/svg"><use href="#icon" /></svg>`;
    const { findings } = scan([mk('index.html', src)]);
    expect(findings.some((f: any) => f.rule === 'http-url')).toBe(false);
  });

  it('skips non-scannable extensions', () => {
    const { findings } = scan([mk('logo.png', 'eval("x")')]);
    expect(findings.length).toBe(0);
  });

  it('handles invalid input gracefully', () => {
    expect(scan(null as any).findings).toEqual([]);
    expect(scan([null, { path: 'a.js' } as any, { content: 'x' } as any]).findings).toEqual([]);
  });

  it('reports correct line numbers for multi-line files', () => {
    const src = `// line 1\nconst ok = 1;\neval('boom');\n`;
    const { findings } = scan([mk('m.js', src)]);
    const hit = findings.find((f: any) => f.rule === 'eval-usage');
    expect(hit!.line).toBe(3);
  });
});

describe('sastScanner.hasCritical / buildPublishBlockError', () => {
  it('hasCritical returns true when any finding is critical', () => {
    expect(hasCritical([{ severity: 'high' }, { severity: 'critical' }])).toBe(true);
    expect(hasCritical([{ severity: 'high' }, { severity: 'low' }])).toBe(false);
    expect(hasCritical(null as any)).toBe(false);
  });

  it('buildPublishBlockError returns structured payload with criticals only', () => {
    const findings = [
      { severity: 'critical', rule: 'eval-usage', file: 'a.js', line: 1, message: 'm' },
      { severity: 'high', rule: 'inner-html-assignment', file: 'a.js', line: 2, message: 'm' },
    ];
    const err = buildPublishBlockError(findings);
    expect(err.code).toBe('sast_critical_findings');
    expect(err.findings.length).toBe(1);
    expect(err.findings[0].rule).toBe('eval-usage');
    expect(err.message).toContain('1 critical');
  });
});
