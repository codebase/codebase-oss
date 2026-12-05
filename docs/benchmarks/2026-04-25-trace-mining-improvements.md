# Trace mining — improvements visible in 100% completion runs

The slim chatbot's 20/20 plus the original Codebase Auto N=20 give us
~100 traces of successful builds. Even at 100% completion, the
conversations contain visible inefficiencies, ignored prompt rules,
and missed opportunities. This is what a behavior audit on green
builds turns up.

## Scoreboard of findings

| # | finding | impact | confidence | scaffold(s) |
|---|---------|--------|------------|-------------|
| 1 | next runs `npm run build` ~2.6× per build to "verify" — dominates the 240s mean | **high** — could halve next elapsed | high (50+ build cmds across 19 runs) | next |
| 2 | next does 63 `ls`-after-edit shell calls across 19 runs (~3/run) | medium — wasted shell time | high | next |
| 3 | next does 10 `cd <dir> && ...` shells despite cwd guidance | low — slows nothing meaningful, but ignores prompt | high | next |
| 4 | 0% prompt-cache hit rate across all scaffolds on Codebase Auto | medium — latency, future-cost when we move off MiniMax | high | all |
| 5 | vanilla emits 4× more preamble text (307 chars/msg vs 79 on chatbot) | low — token waste, no user impact | medium | vanilla |
| 6 | "Do not re-read after writing" rule ignored on next (9 violations) | low — small waste, but signal of habit | high | next |
| 7 | Removing `app/api/health/route.ts` to enable static-export — fixed by validator change but trace shows the historical pattern | resolved by [4 fixes commit] but documents past behavior | high | next |
| 8 | Spontaneous quality wins (DOMParser-vs-innerHTML XSS fix on a vanilla run) — collaborator pattern landing | positive | observed | vanilla |
| 9 | Final summary quality varies — vanilla/next great structured output, chatbot terse | low | observed | all |
| 10 | `multi_edit` underused except chatbot — but mostly because prompts ask for single-file changes, not because model is missing it | non-issue | quantified | all |

## Detail

### #1 — next's build-thrashing

Across 19 successful next runs:

```
27× npm run build 2>&1
23× npm run build 2>&1 | tail -N
 5× npm run build
 5× ls -la .next/
 4× cat .next/server/app/index.html | head -
 4× find .next -name "*.html" 2>/dev/null
```

Mean of 2.6 `npm run build` invocations per run. Each takes 30-60s. If
the model trusts that the dev server is the preview (which the
orientation already says), it could do ONE build at the end — or zero
since the harness validator no longer requires built output.

**Action**: strengthen `scaffold-next` orientation with an explicit
anti-pattern. Current line: *"Proxy mode: the preview runs `next dev`,
no separate build step needed during iteration."* That hasn't
landed. Try a more concrete formulation:

> Do not run `npm run build` to verify your edits. The dev server
> reloads on save and the user sees changes immediately. Each
> `npm run build` costs ~45s and produces no value the dev preview
> doesn't already give you. Skip it.

### #2 + #3 — next's verification noise

```
63× ls / find / cat in shell after the final edit (across 19 runs)
10× cd <dir> && <cmd>
```

The model doesn't trust that its writes succeeded. After every edit
it wants to verify with `ls -la`, `find dist -name "*.html"`, etc.

The harness already returns `ok` on a write_file — the model has the
information. Our prompt says: *"Do NOT re-read files after writing
them — the write succeeded if no error was thrown."* That covers
read_file but not shell:ls.

**Action**: extend the rule:

> Do not verify your edits with `shell: ls`, `find`, or `cat`. If a
> write or edit returns without an error, the file is on disk and
> exactly what you wrote. Trust your tools.

The `cd` issue is similar — every shell invocation already runs in
the project root. `cd .` is harmless but `cd apps/www` on a flat
scaffold is a sign the model is confused about layout. The env block
already says cwd; this just needs reinforcement.

### #4 — 0% prompt-cache hit rate

```
scaffold  meanInTokens   meanCachedInputTokens
vanilla   12,663         0
react     11,874         0
svelte    11,887         0
next      21,835         0
chatbot   10,452         0
```

Every turn re-pays ~10-22K input tokens. Anthropic + OpenAI both
support prompt caching (`cache_control: ephemeral`); MiniMax M2.7
likely does too via the OpenAI-compatible cache header but our
provider client may not be sending it.

**Action**: investigate
- Does MiniMax's OpenAI-compatible API honor `cache_control`?
- If yes, does our `anthropicProvider.js` (which handles MiniMax via
  the same code path) send the cache breakpoint?
- If MiniMax doesn't support it, that's a "later" — not blocking
  anything since cost is electricity. Leave a doc note.

For Anthropic models (Sonnet, Opus) and OpenAI-compatible providers
that DO cache, getting this right would cut input-token cost ~80% on
follow-up turns and reduce TTFT by 200-500ms.

### #5 — vanilla's preamble verbosity

Sample assistant texts before tool calls:

```
"I'll add a theme toggle button to index.html that switches between
light and dark palettes using CSS custom properties, with localStorage
persistence. Let me first check the existing files to understand the
current structure." (226 chars)

"Let me check if the theme initialization is wired in main.js:" (61 chars)

"Everything's already wired — `theme.js` handles the toggle and
`tokens.css` defines both palettes. The `#theme-toggle` button
exists in `index.html`..." (281 chars)
```

The user can't see this — it's in the thinking/preamble layer of the
timeline. It costs output tokens (~300 per assistant turn × 4-5 turns
= ~1500 wasted output tokens per vanilla run).

The prompt already says *"Be concise. Lead with the action, not the
reasoning. Don't narrate every step."* — and chatbot's 79-char/msg
shows the model CAN follow it. Vanilla's prompt ("add a theme toggle")
is one of the cases where the model wants to "explain its plan"
because the work is small but the file system is unfamiliar.

**Action**: low priority. Possibly add an example to the
communication section: *"Tool calls don't need narration. ❌ 'Let me
check the existing files first.' ✓ \[just call read_file\]"* But
this is fighting model habit and may not stick.

### #6 — re-reads after edits

Counts of `read_file path` where `path` was already written/edited
earlier in the same run:

```
vanilla 1, react 2, svelte 0, next 9, chatbot 0
```

Same root cause as #2 — model doesn't fully trust that writes
persist. Again, the rule is in AGENTS.md:

> Do NOT re-read files after writing them — the write succeeded if no
> error was thrown.

Strengthen with a concrete consequence:

> If you re-read a file you just wrote, you will see exactly what you
> wrote. There is no scenario in this harness where a write
> "silently" produces different content. Re-reading is wasted time.

### #7 — historical static-export pattern (now resolved)

Before today's `validateBuild` nextjs-branch fix, a typical next run
looked like:

```
1. read_file: app/page.tsx
2. read_file: next.config.ts
3. shell: rm -rf app/api               ← removing the API route
4. edit_file: next.config.ts           ← adding output: 'export'
5. shell: npm run build
6. shell: ls -la out/
```

The model was inferring "I need a root index.html for the validator,
and Next produces one only with `output: 'export'`, which requires
removing API routes." Net: the model was solving a harness bug, not
the user's prompt.

With today's validator fix (commit `a055c35`) the validator checks
`app/page.tsx` existence, not `out/index.html`. **The next sweeps
should now show much shorter elapsed times** (no rm/edit/build dance).
Worth re-running at N=20 to confirm — would expect mean elapsed to
drop from 240s to maybe 60-90s.

### #8 — model spontaneous quality wins

Sample from a vanilla run:

> "The security warning is legitimate — I'll use `DOMParser` to safely
> parse the SVG strings instead of `innerHTML`."

The model spotted a latent XSS surface in code adjacent to its edit
and fixed it. That's the **collaborator bullet** ("if you spot a bug
adjacent to what they asked about, mention it") landing. Not every
run does this, but enough to know the prompt is working.

Don't change anything. Just note that the rule is producing the
intended behavior.

### #9 — summary quality

| scaffold | sample summary length | pattern |
|----------|----------------------|---------|
| vanilla  | 771 chars | structured ("Already existed:" / "Added:") |
| react    | 406 chars | feature list with aesthetic details |
| next     | 450 chars | technical decisions explained |
| chatbot  | 100 chars | terse but accurate |

Chatbot's terseness matches its task complexity (rename two strings)
— the model is calibrating output length to scope. That's good.
Vanilla and next produce the most useful summaries because they
explain *why* the model made certain decisions. Don't change.

### #10 — multi_edit usage

`multi_edit` was used in 1-3 of 20 runs for vanilla/react/svelte/next,
but **20 of 20** for chatbot. The chatbot prompt ("update copy in
EmptyState AND ChatInput") naturally requires editing two files —
multi_edit is the correct tool. The other prompts mostly target one
file per edit.

Sequential edits to the same file (which would be a missed multi_edit
chance) are basically zero across all scaffolds. So this isn't a
problem; the data shows the model picks multi_edit when it's
appropriate.

## Recommended actions, prioritized

1. **Strengthen `scaffold-next` orientation against build-thrashing
   and verification noise.** Two concrete bullets in the orientation
   block. Lowest-friction, biggest impact (~50% next elapsed).
2. **Re-run scaffold-next at N=20 with the new validator.** The
   validator fix should already eliminate most of the build cycles.
   Expect 240s → 60-90s mean. (~20 min)
3. **Investigate prompt caching for MiniMax / our anthropicProvider.**
   Read provider docs, audit our request shape, smoke-test a cache
   round-trip. (~1 hr)
4. **Add a stronger "trust your tools" line** that names `ls`/`find`/`cat`
   as anti-patterns alongside the existing "do not re-read" rule.
   Probably a single bullet under Scope & Quality.
5. **No action on multi_edit, summaries, or the collaborator
   spontaneous-fix pattern** — they're working.

## Trace inspection cheat sheet (extended)

For future rounds, these queries surface specific patterns:

```bash
# Wasted shell verification (ls/find/cat after final edit)
node -e "
const fs=require('fs');
const dir='/tmp/sweep-<label>';
let total=0;
for(const f of fs.readdirSync(dir)){
  if(!f.endsWith('.jsonl'))continue;
  const lines=fs.readFileSync(dir+'/'+f,'utf8').trim().split('\n').map(l=>JSON.parse(l));
  const calls=lines.filter(l=>l.kind==='ws'&&l.type==='tool-executing');
  let lastEdit=-1;
  for(let j=0;j<calls.length;j++){
    const tn=calls[j].payload?.toolName;
    if(['write_file','edit_file','multi_edit'].includes(tn))lastEdit=j;
    if(tn==='shell'&&j>lastEdit&&lastEdit>=0){
      const cmd=calls[j].payload?.toolArgs?.command||'';
      if(/^\\s*(ls|find|cat)\\b/.test(cmd))total++;
    }
  }
}
console.log('wasted ls/find/cat after final edit:',total);
"

# Preamble verbosity per scaffold
node -e "
const fs=require('fs');
const dir='/tmp/sweep-<label>';
let totalChars=0,totalMsgs=0;
for(const f of fs.readdirSync(dir)){
  if(!f.endsWith('.jsonl'))continue;
  const lines=fs.readFileSync(dir+'/'+f,'utf8').trim().split('\n').map(l=>JSON.parse(l));
  for(const l of lines.filter(x=>x.kind==='harness:conversation'&&x.role==='assistant')){
    if(l.content&&l.toolCalls?.length){totalChars+=l.content.length;totalMsgs++;}
  }
}
console.log('preamble avg chars:',Math.round(totalChars/totalMsgs));
"

# Cache hit rate
# (added in run-end.usage.cachedInputTokens; just average across runs)
```
