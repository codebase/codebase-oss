/**
 * User-initiated placeholder image generation spends paid image quota, so it
 * is charged a flat credit price through the inference billing path and
 * refused when the account cannot pay (or has no account to charge).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { anonBinding, createAnonCookieValue } from '../lib/anonymousCookie.js';

const getProject = vi.hoisted(() => vi.fn());
const generateGridImage = vi.hoisted(() => vi.fn());
const credit = vi.hoisted(() => ({
  checkBuildAllowed: vi.fn(),
  debitCredits: vi.fn(),
  logUsage: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => ({ visibility: 'private' })),
  convexMutation: vi.fn(),
  isConvexAvailable: () => true,
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T>(_ctx: unknown, fn: () => T): T => fn(),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_r: any, _s: any, next: any) => next(),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...a: any[]) => getProject(...a) },
}));
vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: vi.fn(async () => ({ ok: false })),
  getServerBasePath: () => '',
  getServerPort: () => null,
  stopServer: vi.fn(async () => {}),
  touchServer: vi.fn(),
}));
vi.mock('../lib/gridImages.js', () => ({
  GRID_VALID_SIZES: new Set(['1216x832']),
  isGridImagesConfigured: () => true,
  generateGridImage: (...a: any[]) => generateGridImage(...a),
}));
vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...a: any[]) => credit.checkBuildAllowed(...a),
  isCreditSystemAvailable: async () => true,
  debitCredits: (...a: any[]) => credit.debitCredits(...a),
  logUsage: (...a: any[]) => credit.logUsage(...a),
}));
vi.mock('../routes/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  requireAuthOrSession: (req: any, res: any, next: any) => {
    const user = req.headers['x-test-user'];
    if (!user) return res.status(401).json({ error: 'missing_auth' });
    req.auth = { sub: user, scopes: ['projects'] };
    return next();
  },
  getSessionExternalId: async (req: any) => req.headers['x-test-user'] || null,
  ownsProject: () => (_req: any, _res: any, next: any) => next(),
}));

import projectRoutes from '../routes/projects.js';
import { IMAGE_GENERATION_CREDITS } from '../services/inferenceBilling.js';

let projectDir: string;

beforeAll(async () => {
  projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'genimg-'));
});
afterAll(async () => {
  await fs.rm(projectDir, { recursive: true, force: true });
});

function request(headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const app = express();
  app.use(express.json());
  app.use(projectRoutes);
  const payload = JSON.stringify({ prompt: 'a red bicycle', path: 'assets/hero.webp', width: 1216, height: 832 });
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as any;
      const req = http.request({
        host: '127.0.0.1', port, path: '/project/p1/generate-image', method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          const text = Buffer.concat(chunks).toString();
          let body: any = text;
          try { body = JSON.parse(text); } catch { /* not json */ }
          resolve({ status: res.statusCode || 0, body });
        });
      });
      req.on('error', (e) => { server.close(); reject(e); });
      req.end(payload);
    });
  });
}

const OWNER = { 'x-test-user': 'owner@example.com' };

beforeEach(() => {
  getProject.mockReset().mockResolvedValue({ id: 'p1', userId: 'owner@example.com', path: projectDir });
  generateGridImage.mockReset().mockResolvedValue({ buffer: Buffer.from('img'), model: 'krea' });
  credit.checkBuildAllowed.mockReset().mockResolvedValue({ allowed: true, creditsRemaining: 1000 });
  credit.debitCredits.mockReset().mockResolvedValue({ costMicrodollars: 0, creditsCharged: IMAGE_GENERATION_CREDITS });
  credit.logUsage.mockReset().mockResolvedValue(undefined);
});

describe('POST /project/:projectId/generate-image billing', () => {
  it('charges the owner the flat image price after a successful generation', async () => {
    const res = await request(OWNER);
    expect(res.status).toBe(200);
    expect(IMAGE_GENERATION_CREDITS).toBeGreaterThan(0);
    expect(credit.debitCredits).toHaveBeenCalledWith('owner@example.com', expect.objectContaining({
      fixedCredits: IMAGE_GENERATION_CREDITS,
      debitKey: expect.stringMatching(/^image:/),
      usageLog: expect.objectContaining({
        buildType: 'image-generation', model: 'krea', provider: 'grid', isCheapModel: false,
      }),
    }));
    expect(credit.logUsage).not.toHaveBeenCalled();
  });

  it('refuses before generating when the balance cannot cover the price', async () => {
    credit.checkBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: IMAGE_GENERATION_CREDITS - 1 });
    const res = await request(OWNER);
    expect(res.status).toBe(402);
    expect(generateGridImage).not.toHaveBeenCalled();
    expect(credit.debitCredits).not.toHaveBeenCalled();
  });

  it('does not charge when generation fails', async () => {
    generateGridImage.mockRejectedValue(new Error('grid down'));
    const res = await request(OWNER);
    expect(res.status).toBe(502);
    expect(credit.debitCredits).not.toHaveBeenCalled();
  });

  it('asks an anonymous owner to sign in, since there is no account to charge', async () => {
    const creator = 'AAAAAAAAAAAAAAAAAAAAAA';
    getProject.mockResolvedValue({ id: 'p1', userId: 'anon_abc', path: projectDir, anonBinding: anonBinding(creator) });
    const res = await request({ Cookie: `cb_anon=${createAnonCookieValue(creator)}` });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('sign_in_required');
    expect(generateGridImage).not.toHaveBeenCalled();
  });
});
