/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountActivity from "../accountActivity.js";
import type * as accountSettings from "../accountSettings.js";
import type * as admin_abuse from "../admin/abuse.js";
import type * as admin_access from "../admin/access.js";
import type * as admin_admins from "../admin/admins.js";
import type * as admin_audit from "../admin/audit.js";
import type * as admin_auth from "../admin/auth.js";
import type * as admin_billing from "../admin/billing.js";
import type * as admin_delivery from "../admin/delivery.js";
import type * as admin_devBypass from "../admin/devBypass.js";
import type * as admin_invites from "../admin/invites.js";
import type * as admin_levers from "../admin/levers.js";
import type * as admin_lifecycle from "../admin/lifecycle.js";
import type * as admin_metrics from "../admin/metrics.js";
import type * as admin_moderation from "../admin/moderation.js";
import type * as admin_opsQueue from "../admin/opsQueue.js";
import type * as admin_periods from "../admin/periods.js";
import type * as admin_plans from "../admin/plans.js";
import type * as admin_pricing from "../admin/pricing.js";
import type * as admin_pricingConfig from "../admin/pricingConfig.js";
import type * as admin_privacy from "../admin/privacy.js";
import type * as admin_referrals from "../admin/referrals.js";
import type * as admin_router from "../admin/router.js";
import type * as admin_secrets from "../admin/secrets.js";
import type * as admin_sessions from "../admin/sessions.js";
import type * as admin_userProjects from "../admin/userProjects.js";
import type * as admin_users from "../admin/users.js";
import type * as annotations from "../annotations.js";
import type * as anonymousTurns from "../anonymousTurns.js";
import type * as apiKeys from "../apiKeys.js";
import type * as authHelpers from "../authHelpers.js";
import type * as buildNotify from "../buildNotify.js";
import type * as compactHistory from "../compactHistory.js";
import type * as compressHistory from "../compressHistory.js";
import type * as credentialVault from "../credentialVault.js";
import type * as credits from "../credits.js";
import type * as crons from "../crons.js";
import type * as deploy from "../deploy.js";
import type * as favorites from "../favorites.js";
import type * as folders from "../folders.js";
import type * as gallery from "../gallery.js";
import type * as invites from "../invites.js";
import type * as launchMigrations from "../launchMigrations.js";
import type * as lz4 from "../lz4.js";
import type * as lz4Wasm from "../lz4Wasm.js";
import type * as marketingAnalytics from "../marketingAnalytics.js";
import type * as messages from "../messages.js";
import type * as modelPricing from "../modelPricing.js";
import type * as modelRetailPricing from "../modelRetailPricing.js";
import type * as modelUsageStats from "../modelUsageStats.js";
import type * as oauth from "../oauth.js";
import type * as opsDigest from "../opsDigest.js";
import type * as peerMessages from "../peerMessages.js";
import type * as plans from "../plans.js";
import type * as preferences from "../preferences.js";
import type * as previewStateLogic from "../previewStateLogic.js";
import type * as pricingRates from "../pricingRates.js";
import type * as projectChats from "../projectChats.js";
import type * as projectDomains from "../projectDomains.js";
import type * as projectSecrets from "../projectSecrets.js";
import type * as projects from "../projects.js";
import type * as prompts from "../prompts.js";
import type * as proofRuns from "../proofRuns.js";
import type * as publishedAnalytics from "../publishedAnalytics.js";
import type * as publishedProjects from "../publishedProjects.js";
import type * as rateLimits from "../rateLimits.js";
import type * as recentChats from "../recentChats.js";
import type * as referralHelpers from "../referralHelpers.js";
import type * as referrals from "../referrals.js";
import type * as reservedSlugs from "../reservedSlugs.js";
import type * as routingReceipts from "../routingReceipts.js";
import type * as seed_codebaseCliClient from "../seed/codebaseCliClient.js";
import type * as sessionActivity from "../sessionActivity.js";
import type * as sessionLogs from "../sessionLogs.js";
import type * as sessions from "../sessions.js";
import type * as shareTokens from "../shareTokens.js";
import type * as stripeWebhookEvents from "../stripeWebhookEvents.js";
import type * as tests_helpers_identity from "../tests/helpers/identity.js";
import type * as usageLog from "../usageLog.js";
import type * as users from "../users.js";
import type * as waitlist from "../waitlist.js";
import type * as whoami from "../whoami.js";
import type * as workspaceTasks from "../workspaceTasks.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountActivity: typeof accountActivity;
  accountSettings: typeof accountSettings;
  "admin/abuse": typeof admin_abuse;
  "admin/access": typeof admin_access;
  "admin/admins": typeof admin_admins;
  "admin/audit": typeof admin_audit;
  "admin/auth": typeof admin_auth;
  "admin/billing": typeof admin_billing;
  "admin/delivery": typeof admin_delivery;
  "admin/devBypass": typeof admin_devBypass;
  "admin/invites": typeof admin_invites;
  "admin/levers": typeof admin_levers;
  "admin/lifecycle": typeof admin_lifecycle;
  "admin/metrics": typeof admin_metrics;
  "admin/moderation": typeof admin_moderation;
  "admin/opsQueue": typeof admin_opsQueue;
  "admin/periods": typeof admin_periods;
  "admin/plans": typeof admin_plans;
  "admin/pricing": typeof admin_pricing;
  "admin/pricingConfig": typeof admin_pricingConfig;
  "admin/privacy": typeof admin_privacy;
  "admin/referrals": typeof admin_referrals;
  "admin/router": typeof admin_router;
  "admin/secrets": typeof admin_secrets;
  "admin/sessions": typeof admin_sessions;
  "admin/userProjects": typeof admin_userProjects;
  "admin/users": typeof admin_users;
  annotations: typeof annotations;
  anonymousTurns: typeof anonymousTurns;
  apiKeys: typeof apiKeys;
  authHelpers: typeof authHelpers;
  buildNotify: typeof buildNotify;
  compactHistory: typeof compactHistory;
  compressHistory: typeof compressHistory;
  credentialVault: typeof credentialVault;
  credits: typeof credits;
  crons: typeof crons;
  deploy: typeof deploy;
  favorites: typeof favorites;
  folders: typeof folders;
  gallery: typeof gallery;
  invites: typeof invites;
  launchMigrations: typeof launchMigrations;
  lz4: typeof lz4;
  lz4Wasm: typeof lz4Wasm;
  marketingAnalytics: typeof marketingAnalytics;
  messages: typeof messages;
  modelPricing: typeof modelPricing;
  modelRetailPricing: typeof modelRetailPricing;
  modelUsageStats: typeof modelUsageStats;
  oauth: typeof oauth;
  opsDigest: typeof opsDigest;
  peerMessages: typeof peerMessages;
  plans: typeof plans;
  preferences: typeof preferences;
  previewStateLogic: typeof previewStateLogic;
  pricingRates: typeof pricingRates;
  projectChats: typeof projectChats;
  projectDomains: typeof projectDomains;
  projectSecrets: typeof projectSecrets;
  projects: typeof projects;
  prompts: typeof prompts;
  proofRuns: typeof proofRuns;
  publishedAnalytics: typeof publishedAnalytics;
  publishedProjects: typeof publishedProjects;
  rateLimits: typeof rateLimits;
  recentChats: typeof recentChats;
  referralHelpers: typeof referralHelpers;
  referrals: typeof referrals;
  reservedSlugs: typeof reservedSlugs;
  routingReceipts: typeof routingReceipts;
  "seed/codebaseCliClient": typeof seed_codebaseCliClient;
  sessionActivity: typeof sessionActivity;
  sessionLogs: typeof sessionLogs;
  sessions: typeof sessions;
  shareTokens: typeof shareTokens;
  stripeWebhookEvents: typeof stripeWebhookEvents;
  "tests/helpers/identity": typeof tests_helpers_identity;
  usageLog: typeof usageLog;
  users: typeof users;
  waitlist: typeof waitlist;
  whoami: typeof whoami;
  workspaceTasks: typeof workspaceTasks;
  workspaces: typeof workspaces;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
