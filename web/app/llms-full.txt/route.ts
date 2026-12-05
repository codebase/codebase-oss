import { NextResponse } from 'next/server';
import { getBaseUrl } from '@/lib/seo/defaults';
import { CONTACT_EMAIL, PUBLIC_SOURCE_URL } from '@/lib/publicUrls';
import { TEMPLATES } from '@/app/(app)/(shell)/templates/templateData';

export const dynamic = 'force-static';
export const revalidate = 86400;

// Long-form, concatenated content intended for LLMs that want the full
// context in one fetch. Keeps descriptions authoritative and canonical
// so downstream summaries are grounded. Cache aggressively; content
// changes via code deploys only.
//
// Served on every environment so staging previews match production —
// indexing is blocked by robots.ts + middleware X-Robots-Tag on any
// non-production env, so the same body leaks nothing.
export async function GET(): Promise<NextResponse> {
  const base = getBaseUrl();
  const templateLinks = TEMPLATES
    .map((template) => `- [${template.title}](${base}/templates/${template.slug}): ${template.description}`)
    .join('\n');

  const body = `# Codebase — AI App Builder (full index)

> Build anything. Own everything. Describe an app, watch the AI build it live, then download the source. Open-source CLI. No training on your code.

## What Codebase is

Codebase is an AI-first app builder that turns a natural-language spec into a running, deployable web app. It runs on open-weight models so developers keep sovereignty over their code, their users, and their costs. Every project is yours to clone, fork, extend, or walk away with — Codebase stores code, not lock-in.

## Why open-weight

Proprietary foundation models make you a tenant. Open-weight models let you be an owner. Codebase uses open-weight models (Llama-family, Qwen-family, and comparable permissive-license models) to produce code whose quality rivals closed systems, while preserving the right to self-host, audit, and modify the model stack.

## Platform pillars

### 1. Build surfaces

- **AI Website Builder** (${base}/ai-website-builder): describe a website, watch it build live, publish, and download the full source.
- **AI App Builder** (${base}/ai-app-builder): the full app workflow — web frontends, mobile packaging, the public API, and deploys from one workspace.
- **Templates** (${base}/templates): pre-made starter apps for common shapes — SaaS, social, agent, commerce, tools. Each is a real, runnable app you own on day zero.
- **Gallery** (${base}/gallery): community-built apps showcased with one-click fork.
- **Frameworks** (${base}/frameworks): empty starting scaffolds for new builds, including Next.js, Vite + React, vanilla, and game baselines.
- **Skills** (${base}/skills): agent instruction sets that shape build behavior, structure, and domain knowledge.
- **Downloads** (${base}/downloads): desktop, mobile, and browser clients connected to the same account and API surfaces.
- **Changelog** (${base}/changelog): shipped changes, fixed alpha blockers, and the honest known-limits list.

#### Template detail pages

${templateLinks}

### 2. Owner-first economics

- **Pricing** (${base}/pricing): transparent plans. A free tier that is genuinely useful, paid tiers priced against compute not per-seat.
- **Referrals** (${base}/referrals): public builder referral program with attribution forwarded into signup and the private dashboard.
- **No data harvesting.** We don't train on your code.
- **Credits never expire** on paid tiers.

### 3. Integrations

- **Stripe** for billing.
- **Convex** for data + realtime.
- **Auth** — Google, GitHub, Discord, and Web3 wallets.

### 4. Legal and trust

- **Terms of Service** (${base}/terms): platform terms.
- **Privacy Policy** (${base}/privacy): privacy and data handling.
- **Data Processing Addendum** (${base}/dpa): processing terms.
- **Security** (${base}/security): vulnerability reporting scope and responsible disclosure guidance.

## Crawl policy

Public surfaces:
- / (home)
- /ai-website-builder
- /ai-app-builder
- /changelog
- /pricing
- /gallery
- /templates
- /frameworks
- /skills
- /downloads
- /referrals
- /terms
- /privacy
- /dpa
- /security

Private surfaces (not crawlable):
- /workspace/
- /api/
- /settings/
- /admin/

## Contact

- Site: ${base}
- GitHub: ${PUBLIC_SOURCE_URL}
- Email: ${CONTACT_EMAIL}
- X: https://x.com/codeaboratory

Canonical URL: ${base}
Generated: ${new Date().toISOString()}
`;

  return new NextResponse(body, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
    },
  });
}
