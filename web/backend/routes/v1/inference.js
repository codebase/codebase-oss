/**
 * @openapi
 * /api/v1/inference/chat:
 *   post:
 *     summary: LLM chat completion
 *     description: Proxy a chat completion request to the configured LLM provider. Supports streaming (SSE) and non-streaming responses. Automatic fallback rechecks model access and balance; each attempt is billed at its served model. Streaming responses end with token usage and a codebase_billing receipt before [DONE].
 *     tags: [Inference]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [model, messages]
 *             properties:
 *               model: { type: string, description: 'Model ID from /api/v1/models' }
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [role, content]
 *                   properties:
 *                     role: { type: string, enum: [system, user, assistant] }
 *                     content: { type: string }
 *               stream: { type: boolean, default: false }
 *               temperature: { type: number, minimum: 0, maximum: 2, default: 0.7 }
 *               max_tokens: { type: integer, default: 4096 }
 *     responses:
 *       200:
 *         description: Chat completion (JSON or SSE stream)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 object: { type: string }
 *                 created: { type: integer }
 *                 model: { type: string, description: 'Model that served the final response; may differ after automatic fallback.' }
 *                 choices:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       index: { type: integer }
 *                       message:
 *                         type: object
 *                         properties:
 *                           role: { type: string }
 *                           content: { type: string }
 *                       finish_reason: { type: string }
 *                 usage:
 *                   type: object
 *                   properties:
 *                     prompt_tokens: { type: integer }
 *                     completion_tokens: { type: integer }
 *                     total_tokens: { type: integer }
 *                     prompt_tokens_details:
 *                       type: object
 *                       properties:
 *                         cached_tokens: { type: integer }
 *                         cache_write_tokens: { type: integer }
 *                 codebase_billing:
 *                   type: object
 *                   properties:
 *                     credits_charged: { type: integer, nullable: true, description: 'Acknowledged charge across attempts; null when settlement could not be confirmed.' }
 *                     usage_estimated: { type: boolean, description: 'True when any attempt was charged from its reservation because provider usage was unavailable. Token usage itself contains only reported counts.' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       402:
 *         description: |
 *           The account cannot pay for the call (`error: insufficient_credits`), or the
 *           API key has used its spending limit (`code: key-budget-exhausted`). The call's
 *           actual cost is debited after it finishes and counts toward the key's limit, so
 *           a key can end past its limit by at most one call's cost.
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       500:
 *         description: Internal server error
 *       503:
 *         description: Credit service could not authorize an automatic fallback. No request is sent to that fallback model.
 */
import { Router } from 'express';
import { MESSAGES_ARRAY_MAX } from '../../constants/api.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { inferenceChatHandler } from '../inference.js';

const router = Router();

// Same handler, and so the same billing, as /inference/chat: the account
// credit gate, the key's spending limit, and the actual cost debited to the
// key afterwards. Connector (OAuth grant) tokens never reach it — see
// CONNECTOR_API_PREFIXES in lib/mcpOauth.js.
router.post('/api/v1/inference/chat', requireApiKey({ scopes: ['inference'] }), async (req, res) => {
  const { messages } = req.body || {};
  if (Array.isArray(messages) && messages.length > MESSAGES_ARRAY_MAX) {
    return res.status(400).json({ error: 'invalid_request', error_description: `messages array must be ≤${MESSAGES_ARRAY_MAX} items` });
  }
  req.auth = { sub: req.userId, scopes: req.apiKey?.scopes || [] };
  return inferenceChatHandler(req, res);
});

export default router;
