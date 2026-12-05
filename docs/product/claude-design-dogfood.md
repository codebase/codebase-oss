# Claude Design Dogfood Notes

Date: 2026-07-24

## Purpose

Evaluate Claude Design as an approachable creation experience and identify ideas
that improve Codebase without turning it into a general-purpose design suite.

## Tests

### Test 1: Complex Build Studio brief

- Requested a dense, three-panel Codebase Build Studio.
- Selected an imported design system and a fully clickable prototype.
- Claude asked eight groups of clarification questions before generating.
- The questions were thoughtful, but the interaction became a configuration
  exercise.
- Generation remained on "Thinking hard" for more than three minutes without
  creating a file. The run was stopped.

### Test 2: Approachable Create screen

- Requested one responsive signed-in Create screen.
- Explicitly asked Claude to make reasonable decisions without follow-up
  questions.
- Used no imported design system.
- The first preview appeared in about 18 seconds and generation completed in
  roughly 30 seconds.
- The result was a usable browser-based interface with a centered prompt,
  optional context controls, starter choices, recent projects, and restrained
  navigation.
- The output remained editable through conversation and a direct visual editor.

## Ideas Worth Keeping

### A clear center of gravity

The first screen answers one question: "What do you want to build?" It does not
ask the user to understand models, scaffolds, providers, branches, sandboxes, or
agent execution before they have created anything.

### Optional context inside the composer

Attach, Style, and Start from controls live inside the prompt surface. They are
available without becoming prerequisites or separate setup pages.

For Codebase these should map to:

- Attach: files, images, requirements, or a URL.
- Style: Auto or a saved design system.
- Start from: blank, template, existing project, or GitHub repository.

### Visual starting points

Four or five recognizable starter choices reduce blank-page anxiety. Their names
should describe outcomes, such as Base app, SaaS app, Game, Dashboard, or Store,
not internal scaffold identifiers.

### Recent work directly below creation

Creation is primary, but returning users can resume a project without navigating
through another dashboard.

### Decisive briefs can skip interrogation

Claude Design can generate immediately when the request has enough constraints.
Codebase should ask at most one to three questions, only when the answer would
materially change the result, and always offer "Decide for me."

### Preview as the product surface

The generated result appears directly in a large preview canvas. Conversation
remains available without visually dominating the artifact.

### Layered editing

Claude Design exposes four editing levels:

- Simple visual editing.
- Pro editing and selection tools.
- Code editing.
- Conversational tweaks.

Codebase should preserve the same progression conceptually, but can initially
reuse existing capabilities:

- Create: approachable prompt and preview.
- Refine: conversational changes and a few expressive controls.
- Workspace: files, git, terminal, agent activity, and advanced controls.

### Expressive tweaks

Claude generated a small set of meaningful controls instead of exposing every CSS
property: accent, density, and starter layout. Codebase could derive two or three
project-specific controls after the first preview, such as visual density,
personality, content depth, motion, or navigation style.

## Ideas To Reject

- A general-purpose suite for slides, resumes, documents, diagrams, and flyers.
- Eight-question setup flows before the user sees anything.
- Design-system setup as a prerequisite for first use.
- A visible model selector in the default creation experience.
- Long silent generation states without a partial preview or useful progress.
- A full Figma-like canvas editor before the create-to-build flow is proven.
- Separate build engines for approachable and advanced users.

## Codebase Recommendation

Build a new default Create surface around the existing Easy Mode and build
engine.

### Stage 1: Create

- One prominent prompt.
- Attach, Style, and Start from controls.
- Four or five visual starter choices.
- Recent projects below.
- Auto model and automatic scaffold selection.

### Stage 2: First preview

- Create the project immediately.
- Show useful progress and partial output.
- Prioritize the earliest valid preview.
- Offer Stop and redirect while generation continues safely.

### Stage 3: Refine

- Keep building through conversation.
- Offer two or three project-specific expressive tweaks.
- Support desktop and mobile preview.
- Make "Build this for real" or "Continue building" explicit if the first pass
  is a lightweight prototype.

### Stage 4: Workspace

- Open the existing full workspace for files, git, terminal, deployments,
  secrets, model controls, and agent activity.
- Preserve all context from Create and Refine.

## Product Principle

Codebase should feel as approachable as Claude Design at the beginning, while
ending with something Claude Design does not promise: a tested, exportable,
deployable application with its complete source.

## Success Measures

- Median time from signed-in home to build submission.
- Median time to first valid preview.
- Percentage of users who submit without opening advanced controls.
- Percentage of first previews that receive a follow-up instruction.
- Successful return to an in-progress build after navigation or reload.
- Percentage of Create users who later open Workspace.
