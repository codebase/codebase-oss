/**
 * The security/money-critical Convex surface: functions that MUST stay
 * internal-only. Shared by two guards that check different halves of the
 * contract:
 *   - convexSensitiveInternal.test.ts — each is declared internal* (not public)
 *   - convexOrphanExports.test.ts     — each still has a production caller
 *
 * The second matters because a function can be correctly internal and yet be
 * unreachable: a merge once kept one branch's convex module and the other
 * branch's service, leaving the Stripe claim functions with zero callers
 * (code-ydhr).
 */
// module file (without .ts) -> exported function names that MUST be internal*
export const MUST_BE_INTERNAL: Record<string, string[]> = {
  deploy: ['getConnection', 'latestSiteId', 'getDeploymentByDeployId'],
  credits: ['getBalance', 'checkBuildAllowed'],
  usageLog: ['queryByUser', 'queryBySession', 'successRate', 'recentFailures', 'getPlatformStats'],
  users: ['getByStripeCustomerId', 'getByExternalIdInternal'],
  accountActivity: ['forUser'],
  referrals: ['getMyStats', 'getMyEvents', 'getMyRewards', 'getMyGraph'],
  sessions: ['create', 'get', 'listByUser', 'touch', 'save'],
  oauth: ['getClient', 'listClients', 'revokeToken', 'getDeviceByUserCode'],
  sessionLogs: [
    'appendBuildLog',
    'listBuildLogs',
    'appendToolExecution',
    'listToolExecutions',
    'appendChatMessage',
    'listChatMessages',
  ],
  messages: ['append', 'appendBatch', 'deleteBySessionId', 'getBySessionIdPaginated', 'countBySessionId'],
  projects: ['listActive', 'listByFolder'],
  projectDomains: [
    'listByUser',
    'listByProject',
    'getByHostname',
    'registerAuto',
    'unpublishAuto',
    'claimSlug',
    'releaseSlug',
    'registerCname',
    'remove',
  ],
  // projectSecrets has NO public surface at all: the Express bridge holds the
  // admin key and authenticates the caller before passing a verified
  // callerUserId down. A public export here would be browser-reachable and
  // would trust that id from the client.
  projectSecrets: [
    'ensureProjectKey',
    'getProjectKey',
    'setSecret',
    'deleteSecret',
    'listForProject',
    'recentEvents',
  ],
  // Webhook dedup: a public claim/release would let anyone free a claimed
  // event id and replay a paid invoice.
  stripeWebhookEvents: ['claim', 'markProcessed', 'release', 'cleanup'],
  rateLimits: ['check', 'getBucket'],
  chatRooms: ['getByMatrixRoomId', 'getByWorkspace', 'create', 'updateLastMessage', 'update'],
  chatRoomMembers: ['listByRoom', 'upsert'],
  prompts: ['incrementUsage', 'incrementEditCount', 'listByUser', 'get', 'saveToLibrary'],
  matrixUsers: ['getByUserId', 'getByMatrixId', 'listByUserIds', 'upsert'],
  preferences: ['get'],
  annotations: ['create', 'reply', 'resolve', 'listBySession', 'listReplies'],
  peerMessages: ['send', 'listBySession'],
  shareTokens: ['create', 'revoke', 'listByWorkspace'],
};
