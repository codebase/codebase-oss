import type { Metadata } from 'next';
import Link from 'next/link';
import { Anchor, Badge, Code, List, ListItem, Paper, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { StaticDocShell } from '@/components/layout/StaticDocShell';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { breadcrumbList } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildMetadata({
  title: 'Codebase for AI agents',
  description:
    'Hand your AI agent a key and get back a working app: it builds on your Codebase account, sends you a live preview, takes your changes, and publishes when you allow it, including Base mini apps. REST API and hosted MCP.',
  pathname: '/agents',
  category: 'marketing',
  keywords: ['ai agent api', 'build api', 'mcp server', 'base mini app', 'rest api', 'headless app builder'],
});

const API = 'https://codebase.design';
const MCP_URL = 'https://codebase.design/api/mcp';

const CAPABILITIES: Array<{ title: string; endpoint: string; scope: string; detail: string }> = [
  {
    title: 'Start a build',
    endpoint: 'POST /api/v1/builds',
    scope: 'builds:write',
    detail: 'Send a prompt. Returns 202 with sessionId, projectId, and the status URL to poll. Add an Idempotency-Key header so a retried request returns the original build instead of starting and charging another.',
  },
  {
    title: 'Follow status',
    endpoint: 'GET /api/v1/builds/{sessionId}/status',
    scope: 'builds:read',
    detail: 'Status is building, completed, failed, or cancelled, plus the files written so far, a plain-text summary of what a completed build made, previewUrl, workspaceUrl, sourceUrl, and a readable failure when the build did not succeed. For a live feed, stream GET /api/v1/builds/{sessionId}/events (Server-Sent Events).',
  },
  {
    title: 'Get a preview',
    endpoint: 'POST /api/v1/builds/{sessionId}/preview',
    scope: 'builds:read',
    detail: 'Starts or reuses the running preview and returns previewUrl, a private browser link you can open without signing in, with status ready, starting, or unavailable.',
  },
  {
    title: 'Request changes',
    endpoint: 'POST /api/v1/builds',
    scope: 'builds:write',
    detail: 'Send a new prompt with the same projectId. The follow-up builds on the existing project and the response carries continued: true.',
  },
  {
    title: 'Cancel',
    endpoint: 'POST /api/v1/builds/{sessionId}/cancel',
    scope: 'builds:write',
    detail: 'Stops a running build. Returns status cancelled, or idle if nothing was running.',
  },
  {
    title: 'Download the source',
    endpoint: 'GET /api/v1/projects/{projectId}/export',
    scope: 'projects:read',
    detail: 'Returns the project as a zip, without node_modules, build output, or hidden files such as .env.',
  },
  {
    title: 'Publish',
    endpoint: 'POST /api/v1/deploys',
    scope: 'deploys:write',
    detail: 'Send projectId with provider codebase. Answers 202 right away with status building, a deploy id and the poll path; the fresh build and upload take a minute or two, so poll that path until it reads ready (with the public URL) or error (with a code and message). Only the build output is shipped. Building never publishes: this needs a key you created with deploys:write, which is not selected by default. The same scope is needed to make a project public or unlisted.',
  },
  {
    title: 'Check a deploy',
    endpoint: 'GET /api/v1/deploys/{provider}/{deployId}',
    scope: 'deploys:read',
    detail: 'Returns building, ready with the URL, or error with a code such as BUILD_FAILED and a readable message. Poll every few seconds until it is ready or error. List every publish of a project, with the live one marked, at GET /api/v1/projects/{projectId}/deploys.',
  },
  {
    title: 'Roll back',
    endpoint: 'POST /api/v1/deploys/{deployId}/rollback',
    scope: 'deploys:write',
    detail: 'Puts an earlier publish of the same project back on the live URL in seconds. Nothing is rebuilt.',
  },
  {
    title: 'Unpublish',
    endpoint: 'DELETE /api/v1/projects/{projectId}/site',
    scope: 'deploys:write',
    detail: 'Takes the public site down. The published versions are kept, so a later rollback can bring one back.',
  },
];

const CONNECT = `export CODEBASE_API_KEY="cb_live_..."   # the key you just created

curl ${API}/api/v1/whoami \\
  -H "X-API-Key: $CODEBASE_API_KEY"
# → { "userId": "…", "scopes": ["builds:write", "builds:read", "projects:read"],
#     "keyPrefix": "…", "environment": "live", "expiresAt": … }`;

const SKILL_FILE = `curl -O https://codebase.design/agents/skill.md
# Claude Code: save it as .claude/skills/codebase/SKILL.md`;

const MCP_CLAUDE_CODE =`claude mcp add --transport http codebase ${MCP_URL} \\
  --header "Authorization: Bearer $CODEBASE_API_KEY"`;

const MCP_JSON = `{
  "mcpServers": {
    "codebase": {
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer <your API key>" }
    }
  }
}`;

const BASE_START = `curl -X POST ${API}/api/v1/builds \\
  -H "X-API-Key: $CODEBASE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "An endless runner where you tap to jump over asteroids, with a leaderboard",
       "scaffold": "scaffold-base", "recipe": "game"}'
# 202 → same response as any build. Poll it, preview it, and publish it the same way.`;

const STEP_START = `curl -X POST ${API}/api/v1/builds \\
  -H "X-API-Key: $CODEBASE_API_KEY" \\
  -H "Idempotency-Key: pomodoro-001" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "A pomodoro timer with 25/5 work and break cycles and a session counter"}'
# 202 → { "sessionId": "…", "projectId": "…", "status": "building",
#         "continued": false, "model": "…",
#         "poll": "/api/v1/builds/<sessionId>/status", "workspaceUrl": "…" }
# Sending the same request with the same Idempotency-Key again returns this
# build instead of starting a second one.`;

const STEP_STATUS = `curl ${API}/api/v1/builds/$SESSION_ID/status \\
  -H "X-API-Key: $CODEBASE_API_KEY"
# → { "status": "completed", "summary": "<what the build made, in plain text>",
#     "changedFiles": [...], "previewUrl": "https://…", "previewExpiresAt": …,
#     "workspaceUrl": "…", "sourceUrl": "…", "failure": null, ... }
# Poll every few seconds until status is "completed", "failed", or "cancelled".
# A build that did not succeed has "failure": { "code", "message", "retryable" }.`;

const STEP_PREVIEW = `curl -X POST ${API}/api/v1/builds/$SESSION_ID/preview \\
  -H "X-API-Key: $CODEBASE_API_KEY"
# → { "ok": true, "status": "ready", "previewUrl": "https://…", "previewExpiresAt": …,
#     "workspaceUrl": "…", "sourceUrl": "…" }
# "starting" means the preview is still booting; the link works once it is up.`;

const STEP_FOLLOW_UP = `curl -X POST ${API}/api/v1/builds \\
  -H "X-API-Key: $CODEBASE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"projectId": "'"$PROJECT_ID"'", "prompt": "Add a sound when a cycle ends and a dark theme toggle"}'
# 202 → { "sessionId": "…", "projectId": "<same projectId>", "status": "building",
#         "continued": true, ... }
# Poll the returned sessionId the same way.`;

const STEP_EXPORT = `curl -L ${API}/api/v1/projects/$PROJECT_ID/export \\
  -H "X-API-Key: $CODEBASE_API_KEY" \\
  -o pomodoro.zip`;

const STEP_CANCEL = `curl -X POST ${API}/api/v1/builds/$SESSION_ID/cancel \\
  -H "X-API-Key: $CODEBASE_API_KEY"
# → { "sessionId": "…", "status": "cancelled", "stopped": true, ... }`;

function CodeBlock({ children, label }: { children: string; label: string }) {
  return (
    <Code
      block
      aria-label={label}
      style={{ fontSize: 13, lineHeight: 1.55, overflowX: 'auto', whiteSpace: 'pre', maxWidth: '100%' }}
    >
      {children}
    </Code>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <Stack gap="md" component="section" aria-labelledby={id}>
      <Title order={2} size={24} id={id}>
        {title}
      </Title>
      {children}
    </Stack>
  );
}

export default function AgentsPage() {
  return (
    <MarketingLayout>
      <JsonLd
        id="agents-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Agents', href: '/agents' },
        ])}
      />
      <StaticDocShell
        eyebrow="For AI agents"
        title="Hand your agent a key. Get back a working app."
        subtitle="Your agent builds a real app on your Codebase account, sends you a live preview, takes your changes, and publishes it when you say so, including as a Base mini app. You keep the source. Builds spend your credits, and you set the limit."
      >
        <Stack gap={40}>
          <Text c="dimmed" size="sm">
            For agent platforms and directories: the{' '}
            <Anchor href="/.well-known/agent-card.json">agent card</Anchor>,{' '}
            <Anchor href="/llms.txt">llms.txt</Anchor>, the <Anchor href="/agents/skill.md">skill file</Anchor>, the
            hosted MCP endpoint at <Code>{MCP_URL}</Code>, and the{' '}
            <Anchor href="/api-docs/">OpenAPI reference</Anchor>. The settled payments and the checks each release
            passes are on the <Anchor component={Link} href="/proof">proof page</Anchor>.
          </Text>

          <Section id="capabilities" title="What your agent can do">
            <Text c="dimmed">
              Every call uses the REST API at <Code>{API}/api/v1</Code> with your key in the{' '}
              <Code>X-API-Key</Code> header. Keys only reach builds and projects on the account that created them.
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              {CAPABILITIES.map((capability) => (
                <Paper key={capability.title} withBorder radius="md" p="md">
                  <Stack gap={6}>
                    <Text fw={700}>{capability.title}</Text>
                    <Code style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{capability.endpoint}</Code>
                    <Badge variant="light" size="sm" radius="sm" style={{ alignSelf: 'flex-start', textTransform: 'none' }}>
                      scope {capability.scope}
                    </Badge>
                    <Text size="sm" c="dimmed">
                      {capability.detail}
                    </Text>
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>
          </Section>

          <Section id="pay" title="No key? Your agent can pay">
            <Text c="dimmed">
              An agent with a crypto wallet does not need an account or a key. Ask for a build without one and the API
              answers <Code>402</Code> with an x402 payment offer in USDC on Base. Any x402 client pays it; the payment
              settles in seconds, and the response carries a new API key holding the credits it bought. When those run
              out, the same request offers a top-up on the same key. The offer names the current price and credits.
            </Text>
          </Section>

          <Section id="base" title="Build for Base">
            <Text c="dimmed">
              Add <Code>scaffold: &quot;scaffold-base&quot;</Code> and a <Code>recipe</Code> to the build request and
              your agent starts from the Base starter instead of a blank page. The result is a mini app that opens
              inside the Base App and Farcaster, ready to publish. Recipes are starting points: <Code>game</Code> (a
              playable canvas game with a leaderboard), <Code>payments</Code>, <Code>social</Code>, and{' '}
              <Code>mint</Code>. The prompt still decides what gets built.
            </Text>
            <CodeBlock label="Start a Base mini game">{BASE_START}</CodeBlock>
            <Text c="dimmed" size="sm">
              Publishing a Base app adds its Farcaster manifest and embed tags. To list it in the Base App, register the
              published URL on Base.dev; the publish dialog in the workspace prepares the listing details for you.
            </Text>
          </Section>

          <Section id="setup" title="Set it up">
            <List type="ordered" spacing="lg">
              <ListItem>
                <Text fw={600}>Create your account.</Text>
                <Text c="dimmed">
                  <Anchor component={Link} href="/login">Sign up or sign in</Anchor> the normal way. The agent uses your
                  account; it does not get one of its own.
                </Text>
              </ListItem>
              <ListItem>
                <Text fw={600}>Add credits.</Text>
                <Text c="dimmed">
                  Top up in <Anchor component={Link} href="/settings/billing">Settings → Billing</Anchor> with a credit
                  pack or a plan. Your agent&apos;s builds draw from the same balance exactly like yours do. See{' '}
                  <Anchor component={Link} href="/pricing">pricing</Anchor> for plans and credits.
                </Text>
              </ListItem>
              <ListItem>
                <Text fw={600}>Create a limited API key.</Text>
                <Text c="dimmed">
                  In <Anchor component={Link} href="/settings/api-keys">Settings → API keys</Anchor>, name the key after
                  the agent, select only <Code>builds:write</Code>, <Code>builds:read</Code>, and{' '}
                  <Code>projects:read</Code>, pick an expiry, and set a spending limit in credits. Add{' '}
                  <Code>deploys:read</Code> and <Code>deploys:write</Code> only if you want the agent to publish. The key
                  is shown once, so copy it straight into your agent&apos;s secrets. You can change the limit, revoke, or rotate
                  the key from the same page at any time.
                </Text>
              </ListItem>
              <ListItem>
                <Text fw={600}>Connect your agent.</Text>
                <Text c="dimmed" mb="xs">
                  Any agent that can make HTTP requests can use the key. Give it the key as an environment variable and
                  have it call <Code>GET /api/v1/whoami</Code> first to confirm the key and its scopes:
                </Text>
                <CodeBlock label="Connect with curl">{CONNECT}</CodeBlock>
                <Text c="dimmed" mt="md" mb="xs">
                  <Text span fw={600} c="var(--mantine-color-text)">Give your agent the skill file.</Text>{' '}
                  <Anchor href="/agents/skill.md">skill.md</Anchor> is the whole build, poll, and hand-off loop in one
                  short Markdown file an agent can load as instructions. Claude Code users can drop it into{' '}
                  <Code>.claude/skills/codebase/SKILL.md</Code>.
                </Text>
                <CodeBlock label="Download the skill file">{SKILL_FILE}</CodeBlock>
                <Text c="dimmed" mt="md" mb="xs">
                  MCP clients connect to the hosted endpoint at <Code>{MCP_URL}</Code> with the same key
                  (<Code>Authorization: Bearer</Code>). Nothing to install. The tools call the same API, so the key&apos;s
                  scopes and credit limit apply. In Claude Code:
                </Text>
                <CodeBlock label="Claude Code">{MCP_CLAUDE_CODE}</CodeBlock>
                <Text c="dimmed" mt="xs" mb="xs">Clients that take a URL and headers, such as Cursor:</Text>
                <CodeBlock label="MCP client config">{MCP_JSON}</CodeBlock>
                <Text c="dimmed" size="sm" mt="xs">
                  In claude.ai or ChatGPT, add a custom connector with the URL <Code>{MCP_URL}</Code> and no key: you
                  sign in to Codebase, approve the app and choose its credit limit, and can disconnect it any time under
                  Settings → API keys. The full route contract is in the{' '}
                  <Anchor href="/api-docs/">OpenAPI reference</Anchor> and the{' '}
                  <Anchor component={Link} href="/docs/api">API docs</Anchor>.
                </Text>
              </ListItem>
            </List>
          </Section>

          <Section id="example" title="Example: a pomodoro timer, start to finish">
            <Text c="dimmed">
              This is the whole loop an agent runs. Responses are trimmed to the fields it needs.
            </Text>

            <Text fw={600}>1. Start the build</Text>
            <CodeBlock label="Start a build">{STEP_START}</CodeBlock>

            <Text fw={600}>2. Follow status</Text>
            <CodeBlock label="Poll build status">{STEP_STATUS}</CodeBlock>

            <Text fw={600}>3. Open a preview</Text>
            <CodeBlock label="Start a preview">{STEP_PREVIEW}</CodeBlock>
            <Text c="dimmed" size="sm">
              <Code>previewUrl</Code> is a browser link: hand it to your human and it opens the private preview in any
              browser, without signing in. The link carries a short-lived token and expires at <Code>previewExpiresAt</Code> (about 15
              minutes), so fetch a fresh one from the status or preview call when it runs out.{' '}
              <Code>workspaceUrl</Code> opens the project in Codebase for you when you are signed in, and{' '}
              <Code>sourceUrl</Code> downloads the zip with the same key.
            </Text>
            <Text c="dimmed" size="sm">
              The link swaps its token for a cookie on the preview site and redirects, so a script that inspects the
              preview has to keep cookies across that redirect:{' '}
              <Code>curl -c jar -b jar -L &quot;$PREVIEW_URL&quot;</Code>. A client without a cookie jar, such as a
              plain <Code>fetch</Code>, gets 403.
            </Text>

            <Text fw={600}>4. Request a change</Text>
            <CodeBlock label="Request a follow-up change">{STEP_FOLLOW_UP}</CodeBlock>

            <Text fw={600}>5. Download the source</Text>
            <CodeBlock label="Download the project source">{STEP_EXPORT}</CodeBlock>

            <Text fw={600}>Stop a build that is going the wrong way</Text>
            <CodeBlock label="Cancel a build">{STEP_CANCEL}</CodeBlock>
          </Section>

          <Section id="limits" title="Good to know">
            <List spacing="sm">
              <ListItem>
                Projects your agent builds belong to your account. Sessions and projects owned by anyone else return 404.
              </ListItem>
              <ListItem>
                Before a build starts, the API checks your plan and credits. Running out of credits returns 402, too many
                builds at once returns 429, and a full project allowance returns 409.
              </ListItem>
              <ListItem>
                A key that has used its spending limit gets 402 with code <Code>key-budget-exhausted</Code>, and a build
                that reaches the limit stops with its files kept. Raise or remove the limit in{' '}
                <Anchor component={Link} href="/settings/api-keys">Settings → API keys</Anchor>.
              </ListItem>
              <ListItem>
                Retrying a start with the same <Code>Idempotency-Key</Code> within 24 hours returns the original build.
                Reusing a key for a different request returns 409.
              </ListItem>
              <ListItem>
                Starting builds and publishing are rate limited per plan, on top of the credit check. Status checks
                and history reads have their own, much higher limit.
              </ListItem>
              <ListItem>
                Revoking the key in <Anchor component={Link} href="/settings/api-keys">Settings → API keys</Anchor>{' '}
                cuts the agent off immediately; its projects stay in your account.
              </ListItem>
            </List>
          </Section>
        </Stack>
      </StaticDocShell>
    </MarketingLayout>
  );
}
