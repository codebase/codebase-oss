/**
 * @openapi
 * /api/v1/enhance-prompt:
 *   post:
 *     summary: Enhance a build prompt
 *     description: Takes a short user prompt and returns an expanded, more descriptive version that produces better build outputs. Uses a cheap model internally.
 *     tags: [Platform]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [prompt]
 *             properties:
 *               prompt: { type: string, minLength: 3, description: 'Short build description to enhance' }
 *     responses:
 *       200:
 *         description: Enhanced prompt
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 enhanced: { type: string, description: 'Expanded prompt' }
 *                 original: { type: string, description: 'Original input' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       502:
 *         description: All LLM providers failed
 *       500:
 *         description: Internal error
 */
import { Router } from 'express';
import { getProviderEndpoint, PROVIDERS } from '../../providers/registry.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1EnhancePrompt');
const router = Router();

const SYSTEM_PROMPT = `You are a prompt enhancement assistant for an AI app builder. The user gives you a description of what they want to build. Your job is to return an improved version of the prompt that will produce a better build result.

Adapt to what the user wrote:
- SHORT prompts (under ~200 chars): expand into 2-4 sentences with specifics — UI style, colour scheme, key features, layout. Write in first person ("I want…" / "Build me…").
- DETAILED prompts (bullet points, constraints, design notes): preserve the structure. Tighten wording, fill gaps (missing colour palette, responsive behaviour, accessibility notes), reorder for clarity. Do NOT flatten bullets into a paragraph.

Universal rules:
- Keep the user's original intent — do not change what they want to build
- Do NOT add framework names, code references, or implementation details
- Do NOT invent features the user didn't ask for; only fill in obvious missing specifics
- Return ONLY the enhanced prompt text — no preamble, no "Here's your improved prompt", no markdown fences`;

const ENHANCE_MODELS = ['groq:llama-3.3-70b-versatile', 'google:gemini-2.0-flash', 'openai:gpt-4o-mini'];

router.post('/api/v1/enhance-prompt', requireApiKey(), async (req, res) => {
  const { prompt } = req.body || {};
  if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 3) {
    return res.status(400).json({ error: 'prompt required (min 3 chars)' });
  }

  const trimmed = prompt.trim();

  for (const modelKey of ENHANCE_MODELS) {
    try {
      const [providerId, modelId] = modelKey.split(':');
      const provider = PROVIDERS[providerId];
      if (!provider?.apiKey) continue;

      const endpoint = getProviderEndpoint(providerId);
      const response = await fetch(`${endpoint}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: modelId,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: trimmed },
          ],
          max_tokens: 1024,
          temperature: 0.7,
        }),
      });

      if (!response.ok) continue;

      const data = await response.json();
      const enhanced = data.choices?.[0]?.message?.content?.trim();
      if (enhanced) {
        return res.json({ enhanced, original: trimmed });
      }
    } catch (err) {
      log.debug('Enhance provider failed, trying next', { error: err.message });
    }
  }

  res.status(502).json({ error: 'All enhancement providers failed' });
});

export default router;
