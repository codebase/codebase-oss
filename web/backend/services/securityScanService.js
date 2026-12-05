/**
 * Security Scan Service
 * 
 * Runs automated security analysis on projects before gallery publish.
 * Checks for: dependency vulnerabilities, hardcoded secrets, dangerous patterns,
 * and common web security issues.
 * 
 * Scores: 'pass' | 'warn' | 'fail'
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs/promises';
import { createLogger } from '../lib/logger.js';

const execFileAsync = promisify(execFile);
const log = createLogger('SecurityScan');

// ──────────────────────────────────────────────
// Pattern definitions for static analysis
// ──────────────────────────────────────────────

const CRITICAL_PATTERNS = [
  {
    name: 'eval-usage',
    description: 'Dynamic code execution via eval()',
    pattern: /\beval\s*\(/g,
    severity: 'critical',
    remediation: 'Replace eval() with JSON.parse() for data or a safer alternative for dynamic behavior.',
  },
  {
    name: 'function-constructor',
    description: 'Dynamic code execution via Function constructor',
    pattern: /\bnew\s+Function\s*\(/g,
    severity: 'critical',
    remediation: 'Avoid using new Function() — use static code paths instead.',
  },
  {
    name: 'hardcoded-api-key',
    description: 'Possible hardcoded API key or secret',
    pattern: /(sk[-_](?:live|test|prod)[_-][a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{36}|gsk_[a-zA-Z0-9]{20,}|sk-[a-zA-Z0-9]{20,}|AIza[a-zA-Z0-9_-]{35})/g,
    severity: 'critical',
    remediation: 'Move secrets to environment variables. Never hardcode API keys in source code.',
  },
  {
    name: 'hardcoded-password',
    description: 'Possible hardcoded password',
    pattern: /(?:password|passwd|pwd)\s*[=:]\s*["'][^"']{8,}["']/gi,
    severity: 'critical',
    remediation: 'Store passwords in environment variables or a secrets manager.',
  },
];

const HIGH_PATTERNS = [
  {
    name: 'dangerous-html',
    description: 'dangerouslySetInnerHTML without visible sanitization',
    pattern: /dangerouslySetInnerHTML/g,
    severity: 'high',
    remediation: 'Use DOMPurify.sanitize() before rendering user-generated HTML.',
  },
  {
    name: 'innerHTML-assignment',
    description: 'Direct innerHTML assignment (XSS risk)',
    pattern: /\.innerHTML\s*=/g,
    severity: 'high',
    remediation: 'Use textContent instead, or sanitize HTML with DOMPurify before assigning.',
  },
  {
    name: 'sql-concatenation',
    description: 'SQL query with string concatenation (injection risk)',
    pattern: /(?:SELECT|INSERT|UPDATE|DELETE|FROM|WHERE).*\$\{/gi,
    severity: 'high',
    remediation: 'Use parameterized queries ($1, $2) instead of string interpolation.',
  },
  {
    name: 'cors-wildcard',
    description: 'CORS Access-Control-Allow-Origin: * in production',
    pattern: /Access-Control-Allow-Origin['":\s]*['"]\*['"]/g,
    severity: 'high',
    remediation: 'Restrict CORS origin to your domain instead of wildcard *.',
  },
];

const MEDIUM_PATTERNS = [
  {
    name: 'console-log',
    description: 'console.log left in production code',
    pattern: /console\.(log|debug|trace)\s*\(/g,
    severity: 'medium',
    remediation: 'Remove console.log from production code or use a proper logger.',
  },
  {
    name: 'todo-fixme',
    description: 'TODO/FIXME comments indicating incomplete code',
    pattern: /(?:\/\/|\/\*)\s*(?:TODO|FIXME|HACK|XXX)\b/gi,
    severity: 'medium',
    remediation: 'Address TODO/FIXME comments before publishing.',
  },
  {
    name: 'http-url',
    description: 'Hardcoded HTTP URL (should be HTTPS)',
    pattern: /['"]http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0)/g,
    severity: 'medium',
    remediation: 'Use HTTPS URLs for external services.',
  },
];

const ALL_PATTERNS = [...CRITICAL_PATTERNS, ...HIGH_PATTERNS, ...MEDIUM_PATTERNS];

// File extensions to scan
const SCANNABLE_EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.html', '.htm', '.vue', '.svelte',
]);

// Directories to skip
const SKIP_DIRS = new Set([
  'node_modules', '.next', 'dist', 'build', '.git',
  '.codebase', 'coverage', '__pycache__',
]);

// ──────────────────────────────────────────────
// Core scan functions
// ──────────────────────────────────────────────

/**
 * Scan a project directory for security issues
 * @param {string} projectDir - Absolute path to project directory
 * @returns {Promise<ScanResult>}
 */
export async function scanProject(projectDir) {
  const startTime = Date.now();
  const findings = [];

  try {
    // 1. Static analysis (pattern matching)
    const staticFindings = await runStaticAnalysis(projectDir);
    findings.push(...staticFindings);

    // 2. Dependency audit (npm audit)
    const depFindings = await runDependencyAudit(projectDir);
    findings.push(...depFindings);

    // Calculate score
    const score = calculateScore(findings);
    const duration = Date.now() - startTime;

    const result = {
      score,
      findings,
      summary: buildSummary(findings),
      scannedAt: new Date().toISOString(),
      duration,
    };

    log.info(`Security scan complete: ${score}`, {
      projectDir: path.basename(projectDir),
      findings: findings.length,
      critical: findings.filter(f => f.severity === 'critical').length,
      high: findings.filter(f => f.severity === 'high').length,
      duration,
    });

    return result;
  } catch (error) {
    log.error('Security scan failed', { error: error.message, projectDir });
    return {
      score: 'error',
      findings: [],
      summary: { total: 0, critical: 0, high: 0, medium: 0, low: 0 },
      error: error.message,
      scannedAt: new Date().toISOString(),
      duration: Date.now() - startTime,
    };
  }
}

/**
 * Run static pattern analysis on source files
 */
async function runStaticAnalysis(projectDir) {
  const findings = [];
  const files = await collectSourceFiles(projectDir);

  for (const filePath of files) {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const relativePath = path.relative(projectDir, filePath);

      for (const rule of ALL_PATTERNS) {
        const matches = content.matchAll(rule.pattern);
        for (const match of matches) {
          // Calculate line number
          const beforeMatch = content.slice(0, match.index);
          const lineNumber = (beforeMatch.match(/\n/g) || []).length + 1;

          findings.push({
            type: 'static-analysis',
            rule: rule.name,
            severity: rule.severity,
            description: rule.description,
            file: relativePath,
            line: lineNumber,
            match: match[0].slice(0, 80), // Truncate match for display
            remediation: rule.remediation,
          });
        }
      }
    } catch {
      // Skip files that can't be read
    }
  }

  return findings;
}

/**
 * Run npm audit on project dependencies
 */
async function runDependencyAudit(projectDir) {
  const findings = [];
  const packageJsonPath = path.join(projectDir, 'package.json');

  try {
    await fs.access(packageJsonPath);
  } catch {
    return findings; // No package.json, skip
  }

  try {
    const { stdout } = await execFileAsync('npm', ['audit', '--json', '--audit-level=low'], {
      cwd: projectDir,
      timeout: 30_000,
    });

    const auditResult = JSON.parse(stdout);
    const vulnerabilities = auditResult.vulnerabilities || {};

    for (const [name, vuln] of Object.entries(vulnerabilities)) {
      const severity = mapNpmSeverity(vuln.severity);
      findings.push({
        type: 'dependency-audit',
        rule: 'vulnerable-dependency',
        severity,
        description: `${name}@${vuln.range}: ${vuln.title || 'Known vulnerability'}`,
        pkg: name,
        version: vuln.range,
        fixAvailable: vuln.fixAvailable,
        remediation: vuln.fixAvailable
          ? `Run: npm audit fix (or npm install ${name}@latest)`
          : `No automatic fix available. Consider replacing ${name}.`,
      });
    }
  } catch (error) {
    // npm audit exits non-zero when vulnerabilities found — parse stdout anyway
    if (error.stdout) {
      try {
        const auditResult = JSON.parse(error.stdout);
        const vulnerabilities = auditResult.vulnerabilities || {};
        for (const [name, vuln] of Object.entries(vulnerabilities)) {
          const severity = mapNpmSeverity(vuln.severity);
          findings.push({
            type: 'dependency-audit',
            rule: 'vulnerable-dependency',
            severity,
            description: `${name}: ${vuln.title || vuln.severity + ' vulnerability'}`,
            pkg: name,
            fixAvailable: !!vuln.fixAvailable,
            remediation: vuln.fixAvailable
              ? `Run: npm audit fix`
              : `Consider replacing ${name} with a secure alternative.`,
          });
        }
      } catch {
        log.debug('npm audit output not parseable', { error: error.message });
      }
    }
  }

  return findings;
}

// ──────────────────────────────────────────────
// Helper functions
// ──────────────────────────────────────────────

/**
 * Recursively collect source files for scanning
 */
async function collectSourceFiles(dir, files = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;

    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      await collectSourceFiles(fullPath, files);
    } else if (entry.isFile() && SCANNABLE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }

  return files;
}

/**
 * Map npm audit severity to our severity levels
 */
function mapNpmSeverity(npmSeverity) {
  switch (npmSeverity) {
    case 'critical': return 'critical';
    case 'high': return 'high';
    case 'moderate': return 'medium';
    case 'low': return 'low';
    default: return 'medium';
  }
}

/**
 * Calculate overall score based on findings
 */
function calculateScore(findings) {
  const criticalCount = findings.filter(f => f.severity === 'critical').length;
  const highCount = findings.filter(f => f.severity === 'high').length;

  if (criticalCount > 0) return 'fail';
  if (highCount > 0) return 'warn';
  return 'pass';
}

/**
 * Build summary object from findings
 */
function buildSummary(findings) {
  return {
    total: findings.length,
    critical: findings.filter(f => f.severity === 'critical').length,
    high: findings.filter(f => f.severity === 'high').length,
    medium: findings.filter(f => f.severity === 'medium').length,
    low: findings.filter(f => f.severity === 'low').length,
  };
}
