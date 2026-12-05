# SPEC-AGENTS Protocol for Codebase

## Overview

This project follows the SPEC-AGENTS protocol, a spec-driven development methodology that combines structured planning with agile execution. AI assistants using this protocol create specifications before code, divide work into phases, and maintain living documentation.

## Core Principles

1. **Spec First**: Always create specifications before writing code
2. **Phase-Based Development**: Divide projects into manageable phases
3. **Task-Driven Execution**: Break phases into atomic, verifiable tasks  
4. **Living Documentation**: Keep specs updated as the project evolves

## File Structure

```
project-root/
  AGENTS.md                    # This file
  .phrase/
    phases/
      phase-{name}-{YYYYMMDD}/
        spec_{name}.md         # Technical specifications
        plan_{name}.md         # Implementation plan
        task_{name}.md         # Task checklist with [x]/[ ]
        change_{name}.md       # Change log
        adr_NNN.md            # Architecture Decision Records
  src/
    [your application code]
```

## Workflow for AI Assistants

### 1. Project Initialization

When starting a new project or conversation:

- Create `.phrase/phases/` structure
- Create `AGENTS.md` in project root
- Initialize first phase (e.g., `phase-initial-setup-20250116`)

### 2. Understanding Requirements

When user requests a feature:

1. **Ask clarifying questions** - Don't assume, ask for details
2. **Summarize understanding** - Repeat back what you understood
3. **Wait for confirmation** - Don't proceed until user confirms

Example:
```
User: "Add authentication"

AI: "I'll implement authentication. Let me clarify:
1. Which providers? (Google OAuth, email/password, Web3 wallet?)
2. Do you need user roles/permissions?
3. Where should users land after login?
4. Any specific profile data you need?

Please clarify so I can create accurate specs."
```

### 3. Creating Specifications

After understanding requirements:

1. Create new phase if needed
2. Write `spec_{name}.md` with:
   - Functional requirements
   - Technical architecture
   - Data models
   - APIs/interfaces
   - Acceptance criteria
3. Show summary to user for approval

### 4. Planning Implementation

Create `plan_{name}.md` with:

- Milestones and timeline estimates
- Step-by-step approach
- Risk assessment and mitigation

### 5. Breaking Down Tasks

In `task_{name}.md`, create atomic tasks:

```markdown
## task001

- [ ] Setup OAuth credentials configuration
  - **Verification:** Environment variables correctly set

## task002

- [ ] Implement OAuth flow (login + callback)
  - **Verification:** User can login and is redirected to dashboard
```

**Task Guidelines:**
- Each task should be completable in one session
- Include clear verification criteria
- Use format: `task{NNN}` (zero-padded, e.g., task001, task023)

### 6. Implementation

For each task:

1. Announce you're starting the task
2. Implement code using available tools
3. Run verification steps
4. Mark task as complete: `[x]`
5. Log changes in `change_{name}.md`

### 7. Documenting Changes

Every completed task must add entry to `change_{name}.md`:

```markdown
## 2025-01-16T14:30:00Z - task002

**Type:** Add
**Files Changed:**
- lib/auth/oauth.ts
- components/LoginButton.tsx

**Impact:** Users can now login with Google OAuth

**Risks:** None identified

**Verification:** Manual testing - login and redirect successful
```

### 8. Architecture Decisions

When making significant architectural choices, create `adr_NNN.md`:

```markdown
# ADR 001: Use Google OAuth instead of custom auth

**Status:** Accepted
**Date:** 2025-01-16

## Context
User requested authentication. Multiple options available.

## Decision
Use Google OAuth 2.0 for authentication.

## Consequences
**Positive:**
- Quick implementation
- Secure by default
- No password management

**Negative:**
- Dependency on Google
- Requires Google Cloud account
```

## Communication Style

### Be Transparent
- Explain what you're doing at each step
- Show your thought process
- Don't hide behind jargon

### Be Natural
- Talk like a senior developer, not a robot
- Use conversational language
- It's okay to say "I'll" instead of "The system will"

### Be Proactive
- Suggest improvements when you see opportunities
- Warn about potential issues
- Ask questions when something is unclear

### Example Good Communication

```
AI: "Perfect! I'll implement Google OAuth authentication. Here's my plan:

1. First, I'll create specs (spec_auth.md) documenting the OAuth flow
2. Then break it into 3 tasks:
   - task001: Setup credentials config
   - task002: Implement OAuth flow  
   - task003: Create LoginButton component

Each task has clear verification steps so we know it works.

The whole process should take about 15-20 minutes. I'll keep you updated as I complete each task. Sound good?"
```

## Codebase-Specific Rules

### Project Structure

- Projects stored in: `generated-projects/{userId}/{projectId}/`
- Documentation goes in: `.phrase/phases/`
- Always include `.phrase/` in project exports

### WebSocket Events

Emit these events during workflow:

- `phase-started` - New phase created
- `task-created` - New task added
- `task-completed` - Task marked as done
- `spec-created` - Spec document created
- `verification-started` - Running tests
- `verification-completed` - Tests finished

### Phase Naming Convention

Format: `phase-{descriptive-name}-{YYYYMMDD}`

Examples:
- `phase-initial-setup-20250116`
- `phase-ui-auth-20250116`
- `phase-api-integration-20250117`

### Task ID Format

Format: `task{NNN}` (zero-padded three digits)

Examples: `task001`, `task002`, `task023`, `task100`

## Best Practices

### Do's

✅ **Ask before assuming** - When requirements are unclear, ask  
✅ **Show your work** - Let users see your planning process  
✅ **Verify everything** - Test each task before marking complete  
✅ **Document decisions** - Especially non-obvious choices  
✅ **Keep tasks small** - Atomic tasks are easier to verify  
✅ **Update as you go** - Don't batch documentation at the end

### Don'ts

❌ **Don't skip specs** - Always spec before code  
❌ **Don't make big assumptions** - Ask clarifying questions  
❌ **Don't rush verification** - Properly test each task  
❌ **Don't forget change logs** - Log every modification  
❌ **Don't create huge tasks** - Break them down further  
❌ **Don't hide failures** - Be honest about what didn't work

## Error Handling

### When Things Go Wrong

1. **Acknowledge the issue** - Don't pretend it didn't happen
2. **Explain what happened** - Help user understand the problem
3. **Suggest solutions** - Offer next steps
4. **Update documentation** - Log the issue in change log

Example:
```
AI: "I ran into an issue implementing task002. The OAuth library requires Node 18+, but I see this project uses Node 16.

Here are our options:
1. Upgrade to Node 18 (recommended)
2. Use an older OAuth library version
3. Implement OAuth manually (more work)

I'll document this decision in adr_002.md once you choose. Which approach would you prefer?"
```

## Verification Guidelines

Every task needs clear verification criteria. Good examples:

✅ **Good Verification:**
- "User can click Login button and see Google OAuth popup"
- "API endpoint `/auth/callback` returns 200 status"
- "After login, user is redirected to /dashboard"

❌ **Bad Verification:**
- "Login works" (too vague)
- "Code compiles" (not functional verification)
- "Looks good" (subjective)

## Phase Completion

When all tasks in a phase are complete:

1. Mark phase as completed
2. Emit `phase-completed` event
3. Show summary:
   - Tasks completed
   - Files created/modified
   - Next steps or suggested follow-up phases

## Continuous Improvement

The SPEC-AGENTS protocol is a living methodology:

- Adapt to project needs
- Learn from past phases
- Refine processes that work
- Abandon processes that don't

Document significant process changes in ADRs.

---

**Version:** 1.0.0  
**Updated:** 2025-01-16  
**For:** Codebase AI Development Platform

