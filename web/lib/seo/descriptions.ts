import type { KeywordCategory } from './defaults';

// Per-route metadata copy. A single source of truth so `buildMetadata` calls
// are one-liners and copy changes happen here once. Flagged TODOs mark
// entries that have shipped with working baselines but still need a
// marketing-copy review before GA.
export interface RouteDescription {
  title: string;
  description: string;
  category: KeywordCategory;
  keywords?: string[];
}

export const routeDescriptions: Record<string, RouteDescription> = {
  '/': {
    title: 'Codebase — AI App Builder',
    description:
      'Build anything. Own everything. Describe an app, watch the AI build it live, then download the source. Open-source CLI. No training on your code.',
    category: 'marketing',
  },
  '/ai-website-builder': {
    title: 'AI Website Builder — Own the Code',
    description:
      'Describe your website and watch the AI build it live. Publish to a real URL, then download the full source. No lock-in and no training on your code.',
    category: 'marketing',
    keywords: [
      'AI website builder',
      'AI site generator',
      'website builder with code export',
      'build a website with AI',
    ],
  },
  '/ai-app-builder': {
    title: 'AI App Builder — Web, Mobile, API, and Deploy',
    description:
      'Build full apps with AI: web frontends, mobile packaging, a public API, and one-click deploys. Real code you own, generated live from a description.',
    category: 'marketing',
    keywords: [
      'AI app builder',
      'build apps with AI',
      'AI code generator',
      'text to app',
    ],
  },
  '/docs': {
    title: 'Codebase Docs',
    description:
      'Developer guides for Codebase workspace builds, API authentication, deploys, project secrets, and the existing API reference.',
    category: 'marketing',
    keywords: ['Codebase docs', 'developer docs', 'API docs'],
  },
  '/changelog': {
    title: 'Changelog & Known Limits',
    description:
      'What shipped in the Codebase alpha, what got fixed, and what does not work yet — the honest list for alpha and beta testers.',
    category: 'marketing',
    keywords: ['changelog', 'release notes', 'known limits', 'alpha status'],
  },
  '/waitlist': {
    title: 'Join the Waitlist',
    description:
      'Codebase opens access in waves. Join the waitlist to be invited with the next group of builders.',
    category: 'marketing',
    keywords: ['waitlist', 'early access', 'AI app builder'],
  },
  '/pricing': {
    title: 'Pricing',
    description:
      'Transparent pricing for the open-source AI app builder. Free tier, monthly, or annual. Credits never expire.',
    category: 'marketing',
    keywords: ['pricing', 'subscription', 'free tier'],
  },
  '/gallery': {
    title: 'Gallery',
    description:
      'Browse apps built by the community. Preview, fork, and use any project as a starting point for your own.',
    category: 'gallery',
  },
  '/templates': {
    title: 'Templates',
    description:
      'Production-ready app templates. Pick a starter, customize it, and ship in minutes.',
    category: 'template',
    keywords: ['starter templates', 'boilerplate', 'web app templates'],
  },
  '/frameworks': {
    title: 'Frameworks',
    description:
      'Browse the starting frameworks your project can be built on, including Next.js, Vite + React, vanilla HTML, and game starters.',
    category: 'prompts',
    keywords: ['frameworks', 'scaffolds', 'Next.js', 'Vite', 'React'],
  },
  '/skills': {
    title: 'Skills',
    description:
      'Browse the skills the Codebase agent knows. Each skill is a small instruction set that shapes how a build looks, behaves, or is structured.',
    category: 'prompts',
    keywords: ['agent skills', 'AI app builder skills', 'system prompts'],
  },
  '/chat': {
    title: 'Chat',
    description:
      'Community chat for builders using Codebase. Share ideas, get unblocked, ship together.',
    category: 'marketing',
  },
  '/downloads': {
    title: 'Download Codebase — Desktop, Mobile, and Browser Apps',
    description:
      'Native Codebase clients for macOS, Windows, Linux, iOS, Android, and Chromium browsers. Same account, same API, same chat — anywhere you build.',
    category: 'marketing',
    keywords: [
      'download codebase',
      'desktop app',
      'macos',
      'windows',
      'linux',
      'ios app',
      'android app',
      'chrome extension',
      'edge extension',
      'firefox extension',
      'tauri',
      'capacitor',
    ],
  },
  '/referrals': {
    title: 'Referrals',
    description:
      'Invite builders to Codebase, preserve referral attribution into signup, and track rewards from the app dashboard.',
    category: 'marketing',
    keywords: ['referrals', 'affiliate program', 'builder rewards'],
  },
  '/settings': {
    title: 'Settings',
    description: 'Manage your Codebase account.',
    category: 'private',
  },
  '/workspace': {
    title: 'Workspace',
    description: 'Your Codebase workspace.',
    category: 'product',
  },
  '/projects': {
    title: 'Projects',
    description: 'Your Codebase projects.',
    category: 'product',
  },
  '/terms': {
    title: 'Terms of Service',
    description: 'Codebase Terms of Service (draft under counsel review).',
    category: 'marketing',
  },
  '/privacy': {
    title: 'Privacy Policy',
    description: 'Codebase Privacy Policy (draft under counsel review). Covers GDPR, CCPA/CPRA, and data handling.',
    category: 'marketing',
  },
  '/dpa': {
    title: 'Data Processing Addendum',
    description: 'Codebase Data Processing Addendum (draft under counsel review).',
    category: 'marketing',
  },
};
