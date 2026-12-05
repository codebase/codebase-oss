/**
 * @openapi
 * /api/v1/search:
 *   post:
 *     summary: Search the public web
 *     description: Authenticated search for Codebase agents. Returns source URLs and snippets from the configured search provider.
 *     tags: [Platform]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [query]
 *             properties:
 *               query: { type: string, minLength: 1, maxLength: 500 }
 *               max_results: { type: integer, minimum: 1, maximum: 10, default: 5 }
 *     responses:
 *       200:
 *         description: Search results
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       429:
 *         $ref: '#/components/responses/RateLimited'
 *       502:
 *         description: Search provider failed
 *       503:
 *         description: Search is not configured
 */
import { Router } from 'express';
import { env } from '../../lib/env.js';
import { createLogger } from '../../lib/logger.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { searchWeb, WebSearchError } from '../../services/webSearchService.js';

const log = createLogger('V1Search');
const router = Router();

const searchRateLimit = rateLimit({
  family: 'search.web',
  identifier: (req) => ({ key: `u:${req.userId}`, tier: 'free' }),
  limits: {
    anon:    { capacity: 5,  refillPerSec: 5 / 60 },
    free:    { capacity: 10, refillPerSec: 10 / 60 },
    starter: { capacity: 10, refillPerSec: 10 / 60 },
    builder: { capacity: 10, refillPerSec: 10 / 60 },
    pro:     { capacity: 10, refillPerSec: 10 / 60 },
  },
});

router.post(
  '/api/v1/search',
  requireApiKey({ anyScopes: ['inference', 'projects'] }),
  searchRateLimit,
  async (req, res) => {
    try {
      const result = await searchWeb({
        apiKey: env.TAVILY_API_KEY,
        query: req.body?.query,
        maxResults: req.body?.max_results,
        signal: req.signal,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json({
        query: result.query,
        provider: result.provider,
        results: result.results,
        duration_ms: result.durationMs,
      });
    } catch (error) {
      if (error instanceof WebSearchError) {
        return res.status(error.status).json({ error: error.code, error_description: error.message });
      }
      log.error('Unexpected web search failure', { error: error?.message });
      return res.status(500).json({ error: 'search_failed', error_description: 'Web search failed.' });
    }
  },
);

export default router;
