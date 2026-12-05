#!/usr/bin/env node
import fs from 'fs-extra';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(backendDir, '.env.local') });

// These services read environment-backed paths and Convex credentials during
// module initialization, so load them only after .env.local is available.
const { projectService } = await import('../services/projectService.js');
const {
  findPublishedProject,
  publishProject,
  verifySnapshotFile,
} = await import('../services/galleryService.js');

const curatedRoot = path.join(backendDir, 'curated-gallery');
const publisher = 'codebase-team';
const verifyOnly = process.argv.includes('--verify-only');

const APPS = [
  {
    projectId: 'showcase-analytics-dashboard',
    source: 'analytics-dashboard',
    slug: 'analytics-dashboard',
    title: 'Pulse Analytics Dashboard',
    description: 'A responsive operations dashboard with KPI cards, revenue trends, activity feeds, settings, and light/dark themes.',
    originalPrompt: 'Build a dashboard app with sidebar navigation, stats overview cards, analytics, and settings pages.',
    tags: ['dashboard', 'analytics', 'vanilla-js'],
  },
  {
    projectId: 'showcase-color-palette',
    source: 'color-palette',
    slug: 'color-palette',
    title: 'Harmony Color Palette',
    description: 'Generate five harmonious colors, copy any hex value, and explore a polished responsive interaction.',
    originalPrompt: 'Build a color palette generator with five harmonious colors and click-to-copy hex codes.',
    tags: ['design-tool', 'interactive', 'vanilla-js'],
  },
  {
    projectId: 'showcase-pixel-runner',
    source: 'pixel-runner',
    slug: 'pixel-runner',
    title: 'Pixel Runner',
    description: 'A playable canvas platformer with jumping, hazards, collectibles, power-ups, scoring, and keyboard controls.',
    originalPrompt: 'Build a playable retro platform game with jumping, collectibles, hazards, and power-ups.',
    tags: ['game', 'canvas', 'javascript'],
  },
  {
    projectId: 'showcase-flowsync',
    source: 'flowsync',
    slug: 'flowsync',
    title: 'FlowSync SaaS Landing Page',
    description: 'A complete responsive SaaS concept with feature bento grid, pricing, testimonials, FAQ, and mobile navigation.',
    originalPrompt: 'Build a modern SaaS landing page with features, pricing, testimonials, FAQ, and a strong conversion flow.',
    tags: ['saas', 'landing-page', 'responsive'],
  },
  {
    projectId: 'showcase-creative-portfolio',
    source: 'creative-portfolio',
    slug: 'creative-portfolio',
    title: 'Creative Developer Portfolio',
    description: 'An editorial portfolio with project showcases, services, about content, contact form, and responsive navigation.',
    originalPrompt: 'Build a refined creative developer portfolio with projects, about, services, and contact sections.',
    tags: ['portfolio', 'creative', 'responsive'],
  },
];

await projectService.initialize();

for (const app of APPS) {
  const sourceDir = path.join(curatedRoot, app.source);
  const projectDir = path.join(projectService.baseOutputDir, publisher, `${app.slug}-${app.projectId}`);
  const sourceIndexPath = path.join(sourceDir, 'index.html');
  if (!await fs.pathExists(sourceIndexPath)) {
    throw new Error(`Curated source is missing index.html: ${app.source}`);
  }

  let result = null;
  if (!verifyOnly) {
    await fs.emptyDir(projectDir);
    await fs.copy(sourceDir, projectDir, { overwrite: true });
    await fs.writeJson(path.join(projectDir, '.codebase-metadata.json'), {
      id: app.projectId,
      projectId: app.projectId,
      name: app.slug,
      displayName: `${app.slug}-${app.projectId}`,
      userId: publisher,
      originalPrompt: app.originalPrompt,
      model: 'Codebase Auto',
      provider: 'codebase',
      scaffoldId: 'scaffold-vanilla',
      publisherVerified: true,
      metadata: { status: 'completed', curated: true },
    }, { spaces: 2 });

    projectService.projectsMetadata.delete(app.projectId);
    result = await publishProject(publisher, app.projectId, app);
  }

  const published = await findPublishedProject(app.projectId);
  if (!published || published.title !== app.title) {
    throw new Error(`Gallery verification failed after publishing ${app.projectId}`);
  }
  const indexVerification = await verifySnapshotFile(
    app.projectId,
    'index.html',
    await fs.readFile(sourceIndexPath),
  );
  console.log(`${app.projectId}: ${verifyOnly ? 'verified' : result.securityBadge} (${indexVerification.bytes} bytes)`);
}

console.log(`${verifyOnly ? 'Verified' : 'Published'} ${APPS.length} curated gallery apps from ${projectService.baseOutputDir}`);
