/**
 * OpenAPI 3.1 Spec Generation (Q-79)
 *
 * Uses swagger-jsdoc to parse @openapi JSDoc annotations from route files
 * and merges them into a single spec served at /api-docs/json.
 */
import swaggerJsdoc from 'swagger-jsdoc';
import path from 'path';
import { fileURLToPath } from 'url';
import { injectCodeSamples } from './codeSamples.js';
import { allScaffolds } from '../services/scaffoldRegistry.js';
import { env } from './env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const serverUrl = env.API_BASE_URL || `http://localhost:${env.PORT}`;

const options = {
  definition: {
    openapi: '3.1.0',
    info: {
      title: 'Codebase Design API',
      version: '1.0.0',
      description:
        'Programmatic access to projects, builds, deploys, gallery, credits, and platform management. ' +
        'Authenticate with an API key in the `X-API-Key` header or a Bearer JWT.',
      contact: { email: 'admin@aipowergrid.io' },
    },
    servers: [
      { url: serverUrl, description: 'Current' },
      { url: 'http://localhost:3001', description: 'Local development' },
      { url: 'https://dev.codebase.design', description: 'Development' },
      { url: 'https://staging.codebase.design', description: 'Staging' },
      { url: 'https://codebase.design', description: 'Production' },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Revocable API key (cb_live_... or cb_test_...)',
        },
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'OAuth2 access token',
        },
      },
      parameters: {
        IdempotencyKey: {
          in: 'header',
          name: 'Idempotency-Key',
          required: false,
          description:
            'Makes the request safe to retry. Keys are scoped to the API key\'s account and kept for 24 hours. ' +
            'A repeat with the same key and body returns the original successful response (status and body) ' +
            'with header `Idempotent-Replayed: true` and does not start or charge another build. ' +
            'The same key with a different body or endpoint returns 409 `idempotency_key_reused`; a repeat while ' +
            'the first request is still being processed returns 409 `idempotency_request_in_progress` with `Retry-After`. ' +
            'Unsuccessful responses are not stored, so the same key can be retried. ' +
            'Returns 503 `idempotency_unavailable` (nothing started) if the key cannot be recorded.',
          schema: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[\\x21-\\x7E]+$' },
        },
      },
      responses: {
        Unauthorized: {
          description: 'Missing or invalid authentication',
          content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } },
        },
        BadRequest: {
          description: 'Invalid request parameters',
          content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } },
        },
        NotFound: {
          description: 'Resource not found',
          content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } },
        },
      },
      schemas: {
        BuildFailure: {
          type: ['object', 'null'],
          description: 'Why the build did not succeed; null while it runs or after it succeeds.',
          properties: {
            code: { type: 'string', description: 'Machine reason, e.g. build-timeout, budget-exceeded, credit_limit, rolled-back, incomplete (the agent stopped before finishing; ask it to continue), PROV-CAP-01' },
            message: { type: 'string', description: 'One plain sentence to show a human' },
            retryable: { type: 'boolean', description: 'Whether the same request can succeed later without a human changing anything (false for out of credits or a blocked account)' },
            detail: { type: 'string', description: 'The backend error text, when it adds something' },
          },
        },
        BuildHandoff: {
          type: 'object',
          description: 'Links an agent can hand to its human.',
          properties: {
            previewUrl: {
              type: ['string', 'null'],
              description: 'Live preview on the project origin (https://p-<projectId>.<preview domain>/preview/<projectId>/?pt=...). A browser link: the short-lived pt token is swapped for a cookie on the preview origin and the response redirects, so a client that drops cookies gets 403 Private preview. Scripts must keep cookies across the redirect, e.g. curl -c jar -b jar -L \"$PREVIEW_URL\". Open it before previewExpiresAt and the preview stays usable for hours; after that, POST /api/v1/builds/{sessionId}/preview for a fresh link. Only returned to the project owner with builds:read; null otherwise.',
            },
            previewExpiresAt: { type: ['integer', 'null'], description: 'Epoch ms after which previewUrl must be re-fetched' },
            workspaceUrl: { type: ['string', 'null'], description: 'The project in the Codebase workspace (owner sign-in required)' },
            sourceUrl: { type: ['string', 'null'], description: 'Zip of the project source. GET with your X-API-Key (projects:read).' },
            failure: { $ref: '#/components/schemas/BuildFailure' },
          },
        },
        CommunityLeaderboardRow: {
          type: 'object',
          properties: {
            rank: { type: 'integer' },
            builderId: { type: 'string' },
            alias: { type: 'string', maxLength: 28 },
            planId: { type: 'string', enum: ['free','starter','builder','pro','team','founder'] },
            voteWeight: { type: 'integer', minimum: 0, maximum: 5 },
            tokensUsed: { type: 'integer', format: 'int64' },
            completedProjects: { type: 'integer' },
            publishedBuilds: { type: 'integer' },
            weightedUpvotes: { type: 'integer', format: 'int64' },
            upvoteCount: { type: 'integer' },
            score: { type: 'integer', format: 'int64', description: 'round(tokens/1000) + completed*250 + weighted_upvotes*100' },
            featuredBuild: { $ref: '#/components/schemas/CommunityFeaturedBuild' },
          },
        },
        CommunityFeaturedBuild: {
          type: ['object', 'null'],
          properties: {
            projectId: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            publishedAt: { type: 'integer', format: 'int64', description: 'epoch ms' },
            viewCount: { type: 'integer' },
            forkCount: { type: 'integer' },
            weightedUpvotes: { type: 'integer', format: 'int64' },
            viewerHasVoted: { type: 'boolean', description: 'Present only when authenticated' },
          },
        },
        CommunityLeaderboardResponse: {
          type: 'object',
          properties: {
            rows: { type: 'array', items: { $ref: '#/components/schemas/CommunityLeaderboardRow' } },
            totals: {
              type: 'object',
              properties: {
                builders: { type: 'integer' },
                publishedBuilds: { type: 'integer' },
                weightedUpvotes: { type: 'integer', format: 'int64' },
              },
            },
            weights: {
              type: 'array',
              description: 'Plan-tier → vote-weight table the leaderboard was computed against.',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  weight: { type: 'integer', minimum: 0, maximum: 5 },
                },
              },
            },
            viewerVoteWeight: { type: 'integer', minimum: 0, maximum: 5, description: 'Effective vote weight of the authenticated caller; 0 for anonymous.' },
          },
        },
        CommunityVoteSet: {
          type: 'object',
          properties: {
            projectIds: { type: 'array', items: { type: 'string' } },
          },
        },
        CreateChatRoomRequest: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string' },
            topic: { type: 'string' },
            workspaceUuid: { type: 'string' },
            inviteUserIds: { type: 'array', items: { type: 'string' } },
          },
        },
        SendChatMessageRequest: {
          type: 'object',
          required: ['body'],
          properties: {
            body: { type: 'string' },
            msgtype: { type: 'string', default: 'm.text' },
            clientMessageId: { type: 'string' },
            replyToEventId: { type: 'string', description: 'Native or bridged event id to reply to.' },
          },
        },
        EditChatMessageRequest: {
          type: 'object',
          required: ['body'],
          properties: {
            body: { type: 'string' },
          },
        },
        ChatReactionRequest: {
          type: 'object',
          required: ['emoji'],
          properties: {
            emoji: { type: 'string' },
          },
        },
        InviteChatMemberRequest: {
          type: 'object',
          required: ['inviteeUserId'],
          properties: {
            inviteeUserId: { type: 'string' },
            inviteeDisplayName: { type: 'string' },
          },
        },
        TypingRequest: {
          type: 'object',
          properties: { typing: { type: 'boolean', default: true } },
        },
        ReadReceiptRequest: {
          type: 'object',
          properties: { eventId: { type: 'string' } },
        },
        BuildChatLink: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            roomId: { type: 'string' },
            workspaceUuid: { type: 'string' },
            projectId: { type: 'string' },
            builderChatId: { type: 'string' },
            builderSessionId: { type: 'string' },
          },
        },
        PrivateBotThread: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            roomId: { type: 'string' },
            createdAt: { type: 'integer' },
            updatedAt: { type: 'integer' },
          },
        },
        PrivateBotMessage: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            threadId: { type: 'string' },
            role: { type: 'string', enum: ['user', 'assistant', 'tool', 'system'] },
            body: { type: 'string' },
            createdAt: { type: 'integer' },
          },
        },
        PrivateBotCommandRequest: {
          type: 'object',
          required: ['command'],
          properties: {
            command: { type: 'string', enum: ['build', 'continue', 'blockers', 'feedback', 'errors', 'status', 'link-build', 'share'] },
            args: { type: 'string' },
            clientInvocationId: { type: 'string' },
          },
        },
        PrivateBotCommandResponse: {
          type: 'object',
          properties: {
            private: { type: 'boolean' },
            thread: { $ref: '#/components/schemas/PrivateBotThread' },
            message: { $ref: '#/components/schemas/PrivateBotMessage' },
          },
        },
        SharePrivateBotMessageRequest: {
          type: 'object',
          properties: {
            summaryBody: { type: 'string' },
          },
        },
      },
    },
    security: [{ ApiKeyAuth: [] }, { BearerAuth: [] }],
  },
  apis: [
    path.join(__dirname, '../routes/v1/*.js'),
    path.join(__dirname, '../routes/apiDocs.js'),
  ],
};

/**
 * Every `scaffoldId` property schema in the spec gets its enum from the
 * scaffold registry, so the documented ids are exactly the manifests on
 * disk and never a list someone has to remember to update.
 */
export function injectScaffoldIds(spec, ids = allScaffolds().map((s) => s.id)) {
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.properties && typeof node.properties === 'object') {
      const prop = node.properties.scaffoldId;
      if (prop && typeof prop === 'object' && prop.type === 'string') prop.enum = [...ids];
    }
    Object.values(node).forEach(visit);
  };
  visit(spec);
  return spec;
}

let _spec = null;

export function getSpec() {
  if (!_spec) {
    _spec = swaggerJsdoc(options);
    injectCodeSamples(_spec);
    injectScaffoldIds(_spec);
  }
  return _spec;
}
