// @ts-check
/**
 * base-app — the Base (wagmi + Next.js) scaffold's one rule that can do real
 * harm on a mainnet-deployable app, plus its wallet wiring: no private keys
 * or secret credentials in client-shipped code (hard error), no
 * next/font/google in sandboxed builds, the Base Account connector pinned to
 * the advertised chain, a portable static export, the mini-app readiness the
 * layout must keep (the ready component and the fc:miniapp embed), a warning
 * when a NEXT_PUBLIC_*KEY carries a value, plus two rules for the kit the
 * scaffold ships: a game loop that derives its own frame delta must clamp it
 * (`game-loop-unclamped-delta`, strict: the guarded engine already does), and
 * a base-kit hook must be called with the app's id
 * (`onchain-hook-without-appid`), or its writes land in nobody's namespace.
 */

import { stripComments } from '../lib.mjs';

/** Client-shipped surface: anything bundled to the browser. */
const CLIENT_DIRS = ['app', 'lib', 'components', 'public'];
const CLIENT_FILE_RE = /\.(t|j)sx?$|\.css$|\.env.*$/;
const NEXT_CONFIG_CANDIDATES = ['next.config.ts', 'next.config.mjs', 'next.config.js'];

// Secret patterns. Tuned to avoid the obvious false positives (the example
// 0x recipient address is 40 hex chars; a private key is 64). Word references
// are only flagged outside comment lines — a comment warning AGAINST private
// keys must not trip the check; a literal 64-hex key is dangerous anywhere.
const SECRET_WORD_PATTERNS = [
  { re: /\bPRIVATE_KEY\b/, msg: 'PRIVATE_KEY reference in client code' },
  { re: /\bMNEMONIC\b/i, msg: 'mnemonic reference in client code' },
  { re: /\b(seed phrase|secretKey|privateKeyToAccount)\b/i, msg: 'key-handling code in client bundle' },
];
const SECRET_LITERAL_RE = /0x[a-fA-F0-9]{64}\b/;

/** The guarded runtime owns the one clamped loop; everything else must use its dt. */
const GAME_RUNTIME_FILES = new Set(['lib/game/engine.ts', 'components/game/GameCanvas.tsx']);
/** Something that looks like deriving a per-frame delta from timestamps. */
const DELTA_DERIVATION_RE = /performance\.now\(\)|Date\.now\(\)|\b(?:dt|delta|elapsed)\s*=\s*\(?\s*(?:ts|t|time|now|timestamp)\b[^;]*-/;
const DELTA_CLAMP_RE = /Math\.min\s*\(|\bclamp\s*\(/;
const KIT_HOOK_NAMES = ['useSubmitScore', 'useBestScore', 'useLeaderboard', 'usePost', 'useFeed', 'useTip', 'useSupporters'];
const KIT_HOOK_NO_ARGS_RE = new RegExp(`\\b(${KIT_HOOK_NAMES.join('|')})\\s*\\(\\s*\\)`, 'g');
const KIT_ABI_RE = /\bcodebase(?:Scores|Posts|Tips)Abi\b/;
const KIT_WRITE_RE = /functionName\s*:\s*["'](?:submit|post|react|tip)["']/;
const APP_ID_RE = /\bAPP_ID\b|\bappIdFor\s*\(|\bappId\b/;

/** @param {string} text */
function nonCommentText(text) {
  return text
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
    .join('\n');
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function baseApp(ctx) {
  for (const file of CLIENT_DIRS.flatMap((dir) => ctx.walk(dir)).filter((f) => CLIENT_FILE_RE.test(f))) {
    const text = ctx.read(file);
    const codeOnly = nonCommentText(text);
    for (const { re, msg } of SECRET_WORD_PATTERNS) {
      if (re.test(codeOnly)) ctx.error('base-client-secret', msg, file, 'Keys and mnemonics never ship to the browser; sign on the user\'s wallet or a server.');
    }
    if (SECRET_LITERAL_RE.test(text)) {
      ctx.error('base-hex-literal', '64-hex literal — looks like a raw private key', file, 'Remove the literal; a private key in client code is compromised the moment it is deployed.');
    }
    if (/from\s+["']next\/font\/google["']/.test(text)) {
      ctx.error('base-google-font', 'next/font/google is not allowed in sandboxed builds; use system or existing local fonts', file);
    }

    if (/\.(t|j)sx?$/.test(file) && !GAME_RUNTIME_FILES.has(file)) {
      const code = stripComments(text);
      // A second loop that computes its own dt and never clamps it tunnels
      // entities after a tab switch; the guarded engine hands every game a
      // clamped dt already.
      if (/requestAnimationFrame\s*\(/.test(code) && DELTA_DERIVATION_RE.test(code) && !DELTA_CLAMP_RE.test(code)) {
        ctx.warn('game-loop-unclamped-delta', 'This requestAnimationFrame loop derives a frame delta without clamping it.', file,
          'Drive the game from GameCanvas (lib/game/engine.ts clamps dt to 50 ms) or clamp with Math.min(dt, 0.05).', { strictError: true });
      }
      // The base-kit hooks namespace every write by appId; a call without one
      // compiles (the argument is typed) only when something else is wrong,
      // and a raw kit write without the app id lands in nobody's namespace.
      for (const match of code.matchAll(KIT_HOOK_NO_ARGS_RE)) {
        ctx.error('onchain-hook-without-appid', `${match[1]}() is called without an appId`, file,
          'Pass APP_ID from @/lib/onchain: the shared contracts namespace every score, post and tip by it.');
      }
      if (KIT_ABI_RE.test(code) && KIT_WRITE_RE.test(code) && !APP_ID_RE.test(code)) {
        ctx.error('onchain-hook-without-appid', 'a base-kit contract write never references the app id', file,
          'Use the hooks in @/lib/onchain, or pass APP_ID as the first argument of submit/post/react/tip.');
      }
    }
  }

  // Sanity: the Base wallet plumbing must still be present.
  for (const required of ['lib/web3/config.ts', 'lib/web3/miniAppConnector.ts', 'app/providers.tsx', 'app/ConnectWallet.tsx', 'app/layout.tsx']) {
    if (!ctx.exists(required)) ctx.error('base-missing-wiring', `missing required Base wiring: ${required}`, required);
  }
  const nextConfigRel = NEXT_CONFIG_CANDIDATES.find((rel) => ctx.exists(rel)) || null;
  if (!nextConfigRel) ctx.error('base-missing-wiring', 'missing required Base wiring: next.config.ts', 'next.config.ts');

  // A missing file is reported once above; every dependent content check
  // skips rather than crashes (an ENOENT here once killed the whole checker
  // on an otherwise-valid project whose next.config.ts had been renamed).
  if (ctx.exists('lib/web3/config.ts')) {
    const web3Config = ctx.read('lib/web3/config.ts');
    if (!/from ["']wagmi\/connectors["']/.test(web3Config) || !/\bbaseAccount\s*\(/.test(web3Config)) {
      ctx.error('base-connector', "use Wagmi's official baseAccount connector", 'lib/web3/config.ts');
    }
    if (/baseAccountConnector/.test(web3Config)) {
      ctx.error('base-connector', 'custom Base Account connectors are not allowed', 'lib/web3/config.ts');
    }
  }

  if (ctx.exists('app/ConnectWallet.tsx')
    && !/connect\s*\(\s*\{\s*connector\s*,\s*chainId:\s*activeChain\.id\s*\}\s*\)/s.test(ctx.read('app/ConnectWallet.tsx'))) {
    ctx.error('base-connect-chain', 'wallet connect must request activeChain.id explicitly', 'app/ConnectWallet.tsx');
  }

  // Mini-app readiness: one build serves the Base App (a standard web app)
  // and Farcaster clients, which show a splash until the app calls
  // sdk.actions.ready() and read the embed from the fc:miniapp meta tag.
  // Both live in the layout, which the model may edit, so both are checked.
  if (ctx.exists('app/layout.tsx')) {
    // Code only: the layout's own comments mention both markers.
    const layout = stripComments(ctx.read('app/layout.tsx'));
    if (!ctx.exists('app/MiniAppReady.tsx') || !/<MiniAppReady\s*\/>/.test(layout)) {
      ctx.error('miniapp-ready-missing', 'app/layout.tsx must mount <MiniAppReady /> inside <Providers>', 'app/layout.tsx', 'Farcaster hosts keep their splash screen up until the app calls sdk.actions.ready(); the component does that and nothing outside a host.');
    }
    if (!/fc:miniapp/.test(layout) && !/miniAppEmbedMeta\s*\(/.test(layout)) {
      ctx.error('embed-meta-missing', 'app/layout.tsx metadata lacks the fc:miniapp embed (other: miniAppEmbedMeta())', 'app/layout.tsx', 'Without the embed a shared link is a plain URL in Farcaster clients instead of a launchable mini app.');
    }
  }

  if (nextConfigRel) {
    const nextConfig = ctx.read(nextConfigRel);
    if (!/output\s*:\s*["']export["']/.test(nextConfig)
      || !/assetPrefix\s*:\s*process\.env\.NODE_ENV\s*===\s*["']production["']\s*\?\s*["']\.["']\s*:\s*undefined/.test(nextConfig)) {
      ctx.error('base-static-export', 'Base apps must produce a portable static export with relative assets', nextConfigRel);
    }
  }

  // A secret RPC key smuggled into a public env var is a softer smell.
  if (ctx.exists('.env.example') && /NEXT_PUBLIC_[A-Z_]*KEY\s*=\s*\S+/.test(ctx.read('.env.example'))) {
    ctx.warn('base-env-key', ".env.example ships a non-empty NEXT_PUBLIC_*KEY — make sure it isn't a secret", '.env.example');
  }
}
