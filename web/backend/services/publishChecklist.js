/**
 * Pre-publish Checklist (Q-27)
 *
 * Lightweight static analysis on the built output before gallery publish.
 * Returns a checklist with pass/warn/fail for each category so the UI can
 * show a summary card and the publish gate can block on failures.
 *
 * Categories:
 *   - SEO: meta tags, title, description, og:image
 *   - Performance: asset sizes, image optimization hints
 *   - Accessibility: lang attr, alt attributes, heading hierarchy
 *   - Security: delegated to Q-22 SAST + securityScanService
 */
import { promises as fs } from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createLogger } from '../lib/logger.js';
import { redactSecrets } from './workspaceSanitize.js';
import { isBaseScaffold } from './scaffoldResolver.js';
import { readMetadata } from '../lib/metadata.js';

const log = createLogger('PublishChecklist');

/**
 * Run all checklist categories against a project directory.
 * @param {string} projectPath
 * @returns {Promise<{ checks: CheckItem[], score: number, canPublish: boolean }>}
 */
export async function runChecklist(projectPath, options = {}) {
  const distDir = path.join(projectPath, 'dist');
  const distExists = await fs.access(distDir).then(() => true).catch(() => false);
  const outDir = path.join(projectPath, 'out');
  const outExists = await fs.access(outDir).then(() => true).catch(() => false);

  const checks = [];

  // ── SEO ──────────────────────────────────────────────────────────
  const htmlPath = distExists
    ? path.join(distDir, 'index.html')
    : outExists ? path.join(outDir, 'index.html') : path.join(projectPath, 'index.html');
  const htmlExists = await fs.access(htmlPath).then(() => true).catch(() => false);
  let html = '';
  if (htmlExists) {
    html = await fs.readFile(htmlPath, 'utf-8');
  }

  checks.push({
    category: 'seo',
    name: 'Page title',
    status: /<title>[^<]+<\/title>/i.test(html) ? 'pass' : 'warn',
    detail: /<title>[^<]+<\/title>/i.test(html) ? 'Title tag present' : 'Missing <title> tag — search engines need it',
  });

  checks.push({
    category: 'seo',
    name: 'Meta description',
    status: /meta\s+name=["']description["']/i.test(html) ? 'pass' : 'warn',
    detail: /meta\s+name=["']description["']/i.test(html)
      ? 'Meta description present'
      : 'Missing meta description — hurts search snippet quality',
  });

  checks.push({
    category: 'seo',
    name: 'Open Graph image',
    status: /meta\s+property=["']og:image["']/i.test(html) ? 'pass' : 'warn',
    detail: /meta\s+property=["']og:image["']/i.test(html)
      ? 'og:image present'
      : 'Missing og:image — link previews will be plain text',
  });

  // ── Performance ──────────────────────────────────────────────────
  const builtDir = distExists ? distDir : outExists ? outDir : null;
  if (builtDir) {
    const jsFiles = await findFiles(builtDir, '.js');
    const cssFiles = await findFiles(builtDir, '.css');

    const totalJsKb = await sumFileSizes(jsFiles) / 1024;
    const totalCssKb = await sumFileSizes(cssFiles) / 1024;

    checks.push({
      category: 'perf',
      name: 'JS bundle size',
      status: totalJsKb < 500 ? 'pass' : 'warn',
      detail: `${Math.round(totalJsKb)}KB total JS (${jsFiles.length} file${jsFiles.length !== 1 ? 's' : ''})`,
    });

    checks.push({
      category: 'perf',
      name: 'CSS bundle size',
      status: totalCssKb < 100 ? 'pass' : 'warn',
      detail: `${Math.round(totalCssKb)}KB total CSS`,
    });
  }

  // ── Accessibility ────────────────────────────────────────────────
  checks.push({
    category: 'a11y',
    name: 'Language attribute',
    status: /html\s+lang=/i.test(html) ? 'pass' : 'warn',
    detail: /html\s+lang=/i.test(html)
      ? 'html lang attribute present'
      : 'Missing lang attribute on <html> — screen readers need it',
  });

  const imgCount = (html.match(/<img\s/gi) || []).length;
  const imgWithAlt = (html.match(/<img\s[^>]*alt=/gi) || []).length;
  if (imgCount > 0) {
    checks.push({
      category: 'a11y',
      name: 'Image alt text',
      status: imgWithAlt === imgCount ? 'pass' : 'warn',
      detail: `${imgWithAlt}/${imgCount} images have alt text`,
    });
  }

  const hasH1 = /<h1[\s>]/i.test(html);
  checks.push({
    category: 'a11y',
    name: 'Heading hierarchy',
    status: hasH1 ? 'pass' : 'warn',
    detail: hasH1 ? 'Has an <h1> element' : 'No <h1> found — important for screen readers and SEO',
  });

  // ── Base App readiness ───────────────────────────────────────────
  // Every Base recipe gets the same checks; the recipe only adds the checks
  // its own flow needs. The secrets check is a hard FAIL (blocks publish via
  // canPublish below) — a key in client code is the one thing a Base App can
  // do that causes real harm.
  const scaffoldId = options.scaffoldId || await readScaffoldId(projectPath);
  if (isBaseScaffold(scaffoldId)) {
    const recipe = options.recipe || await readProjectRecipe(projectPath);
    const src = await collectClientSource(projectPath);
    const allText = src.map((f) => f.content).join('\n');
    const web3Config = await readText(path.join(projectPath, 'lib', 'web3', 'config.ts'));
    const connectWallet = await readText(path.join(projectPath, 'app', 'ConnectWallet.tsx'));
    const nextConfig = await readFirstText(projectPath, [
      'next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs',
    ]);
    const publicEnv = {
      ...await readProjectPublicEnv(projectPath),
      ...(options.productionBuildEnv || {}),
    };

    // Mandatory secrets gate. Combine the canonical redaction catalog (AWS /
    // provider API keys, shared with SAST so they can't drift) with the
    // EVM-specific patterns each scaffold's own build check uses — raw private
    // keys, mnemonics, key handling — which the generic catalog doesn't cover.
    const EVM_SECRET_PATTERNS = [
      { re: /\bPRIVATE_KEY\b/, label: 'PRIVATE_KEY' },
      { re: /\bMNEMONIC\b/i, label: 'mnemonic' },
      { re: /0x[a-fA-F0-9]{64}\b/, label: 'raw private key (64-hex literal)' },
      { re: /\b(?:secretKey|privateKeyToAccount)\b/, label: 'key handling' },
      { re: /\bseed phrase\b/i, label: 'seed phrase' },
    ];
    const secretTypes = new Set();
    // Word references only count outside comment lines — a comment warning
    // AGAINST shipping private keys must not fail the publish. A literal
    // 64-hex key is dangerous anywhere, comments included.
    const stripCommentLines = (content) => String(content || '')
      .split('\n')
      .filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
      .join('\n');
    const RAW_KEY_RE = /0x[a-fA-F0-9]{64}\b/;
    for (const f of src) {
      const { count, types } = redactSecrets(f.content);
      if (count > 0) for (const t of types || []) secretTypes.add(t);
      const codeOnly = stripCommentLines(f.content);
      for (const { re, label } of EVM_SECRET_PATTERNS) {
        const haystack = RAW_KEY_RE.source === re.source ? f.content : codeOnly;
        if (re.test(haystack)) secretTypes.add(label);
      }
    }
    const hasSecret = secretTypes.size > 0;
    checks.push({
      category: 'security',
      name: 'No secrets in client code',
      status: hasSecret ? 'fail' : 'pass',
      detail: hasSecret
        ? `Secret material in client code (${[...secretTypes].join(', ')}) — never ship keys to the browser. Use the user's wallet or a server route.`
        : 'No private keys or secrets found in client code',
    });

    const hasWallet = /from ["']wagmi\/connectors["']/.test(web3Config) && /\bbaseAccount\s*\(/.test(web3Config);
    checks.push({
      category: 'base',
      name: 'Wallet connection',
      status: hasWallet ? 'pass' : 'fail',
      detail: hasWallet
        ? 'Official Wagmi Base Account connector is wired up'
        : 'Use the official Base Account connector from wagmi/connectors',
    });

    const hasNetwork = /\bbaseSepolia\b/.test(web3Config) && /\bactiveChain\b/.test(web3Config);
    checks.push({
      category: 'base',
      name: 'Base network',
      status: hasNetwork ? 'pass' : 'fail',
      detail: hasNetwork
        ? 'Targets a Base chain via the shared config'
        : 'No Base chain reference found — read the chain from lib/web3/config.ts',
    });

    if (options.requiredBaseNetwork) {
      const productionNetwork = String(publicEnv.NEXT_PUBLIC_BASE_NETWORK || '').toLowerCase();
      const networkMatches = productionNetwork === options.requiredBaseNetwork;
      checks.push({
        category: 'base',
        name: 'Production network',
        status: networkMatches ? 'pass' : 'fail',
        detail: networkMatches
          ? `Production artifact targets Base ${options.requiredBaseNetwork}`
          : `Production publish must build with NEXT_PUBLIC_BASE_NETWORK=${options.requiredBaseNetwork}`,
      });
    }

    const explicitChain = /connect\s*\(\s*\{\s*connector\s*,\s*chainId:\s*activeChain\.id\s*\}\s*\)/s.test(connectWallet);
    checks.push({
      category: 'base',
      name: 'Wallet chain matches app',
      status: explicitChain ? 'pass' : 'fail',
      detail: explicitChain
        ? 'Wallet connection explicitly requests the configured active chain'
        : 'Wallet connect can silently target a different chain — pass activeChain.id explicitly',
    });

    const staticExport = /output\s*:\s*["']export["']/.test(nextConfig);
    checks.push({
      category: 'publish',
      name: 'Static production build',
      status: staticExport && htmlExists && outExists ? 'pass' : 'fail',
      detail: staticExport && htmlExists && outExists
        ? 'Next static export produced out/index.html'
        : 'Base publish requires output: "export" and a successful build that produces out/index.html',
    });

    // Advisory, not blocking: this regex cannot tell a zero-address
    // transaction target from a legitimate `address(0)` guard that protects
    // against exactly that mistake.
    const zeroAddress = /0x0{40}\b/i.test(allText);
    checks.push({
      category: 'base',
      name: 'No zero-address transactions',
      status: zeroAddress ? 'warn' : 'pass',
      detail: zeroAddress
        ? 'A zero address appears in client code — confirm it is a guard, not a transaction target, before publishing'
        : 'No zero-address transaction target found',
    });

    const hasTxState = /useWaitForTransactionReceipt/.test(allText);
    checks.push({
      category: 'base',
      name: 'Transaction states',
      status: hasTxState ? 'pass' : 'warn',
      detail: hasTxState
        ? 'Tracks transaction confirmation state'
        : 'No tx-state tracking — show pending/confirmed/failed with useWaitForTransactionReceipt',
    });

    const hasBuilderCode = /NEXT_PUBLIC_CODEBASE_BUILDER_CODE/.test(web3Config)
      && /NEXT_PUBLIC_BUILDER_CODE/.test(web3Config)
      && /Attribution\.toDataSuffix/.test(web3Config)
      && /\bdataSuffix\b/.test(web3Config);
    checks.push({
      category: 'base',
      name: 'Builder Code ready',
      status: hasBuilderCode ? 'pass' : 'warn',
      detail: hasBuilderCode
        ? 'Platform and project Builder Codes can be attributed together'
        : 'Add optional platform and project Builder Code attribution before launch',
    });

    // A payment flow with no production recipient sends money nowhere. The
    // Payments recipe always has one; any other recipe that reads the
    // recipient env var has grown a payment flow and is held to the same bar.
    const takesPayments = recipe === 'payments' || /NEXT_PUBLIC_TIP_RECIPIENT/.test(allText);
    if (takesPayments) {
      const recipient = String(publicEnv.NEXT_PUBLIC_TIP_RECIPIENT || '').trim();
      const recipientReady = /^0x[a-fA-F0-9]{40}$/.test(recipient)
        && !/^0x0{40}$/i.test(recipient);
      checks.push({
        category: 'base',
        name: 'Payment recipient',
        status: recipientReady ? 'pass' : 'fail',
        detail: recipientReady
          ? 'Production payment recipient is configured'
          : 'Set a non-zero NEXT_PUBLIC_TIP_RECIPIENT production value before publishing',
      });
    }

    const hasMobile = /width=device-width|100dvh|@media|max-width|viewport/i.test(allText);
    checks.push({
      category: 'base',
      name: 'Mobile ready',
      status: hasMobile ? 'pass' : 'warn',
      detail: hasMobile
        ? 'Has responsive / mobile-friendly styles'
        : 'No responsive styles detected — Base apps are mobile-first',
    });
  }

  // ── Score ────────────────────────────────────────────────────────
  const total = checks.length;
  const passed = checks.filter(c => c.status === 'pass').length;
  const failures = checks.filter(c => c.status === 'fail').length;
  const score = total > 0 ? Math.round((passed / total) * 100) : 100;
  const canPublish = failures === 0; // warns are allowed

  return { checks, score, canPublish };
}

// ─── Helpers ──────────────────────────────────────────────────────────

async function findFiles(dir, ext) {
  const results = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules') {
        results.push(...(await findFiles(full, ext)));
      } else if (entry.isFile() && entry.name.endsWith(ext)) {
        results.push(full);
      }
    }
  } catch { /* skip unreadable dirs */ }
  return results;
}

async function sumFileSizes(files) {
  let total = 0;
  for (const f of files) {
    try {
      const stat = await fs.stat(f);
      total += stat.size;
    } catch { /* skip */ }
  }
  return total;
}

/** Read the project's scaffold id from its cloned manifest, if present. */
async function readScaffoldId(projectPath) {
  try {
    const raw = await fs.readFile(
      path.join(projectPath, '.codebase', 'scaffold-manifest.json'),
      'utf-8',
    );
    return JSON.parse(raw).scaffoldId || null;
  } catch {
    return null;
  }
}

/** The Base recipe the session persisted with the project, if any. */
async function readProjectRecipe(projectPath) {
  try {
    const meta = await readMetadata(projectPath);
    return meta?.recipe || null;
  } catch {
    return null;
  }
}

async function readText(filePath) {
  try { return await fs.readFile(filePath, 'utf-8'); }
  catch { return ''; }
}

async function readFirstText(root, names) {
  for (const name of names) {
    const content = await readText(path.join(root, name));
    if (content) return content;
  }
  return '';
}

async function readProjectPublicEnv(projectPath) {
  const result = {};
  // Lowest to highest precedence. Explicit productionBuildEnv is merged by
  // the caller afterward and therefore wins over project files.
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    try {
      const parsed = dotenv.parse(await fs.readFile(path.join(projectPath, name), 'utf-8'));
      for (const [key, value] of Object.entries(parsed)) {
        if (/^(NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)/.test(key)) result[key] = value;
      }
    } catch { /* optional env file */ }
  }
  return result;
}

/** Collect browser-shipped source (app/lib/components) for Base readiness checks. */
async function collectClientSource(projectPath) {
  const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.css']);
  const skip = new Set(['node_modules', '.next', 'dist', '.git', '.codebase']);
  const out = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (exts.has(path.extname(entry.name))) {
        try {
          out.push({ path: full, content: await fs.readFile(full, 'utf-8') });
        } catch { /* skip unreadable */ }
      }
    }
  }
  for (const dir of ['app', 'lib', 'components']) {
    await walk(path.join(projectPath, dir));
  }
  return out;
}
