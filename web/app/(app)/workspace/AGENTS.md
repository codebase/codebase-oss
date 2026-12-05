# DOX: Workspace UI

## Purpose

- Own the builder workspace where users chat with the agent, watch live build progress, inspect files, preview generated apps, and request follow-up edits.

## Ownership

- `components/` owns workspace-specific UI panels, preview surfaces, chat controls, and build-state presentation.
- `hooks/` owns WebSocket handlers, build state orchestration, persistence glue, and route-specific client state.
- `contexts/` owns shared workspace context providers.

## Local Contracts
- A pending credit settlement must not overwrite the last estimate with a fabricated zero. Refresh the balance independently and surface the unconfirmed charge; only acknowledged numeric charges replace the estimate.

- WebSocket events and backend build/session payloads are contracts. Coordinate changes with `web/backend/ws/` and related backend tests.
- Preserve project ownership and session visibility checks; never rely on a client-side project id alone for authorization.
- Wait for the resolved user identity before opening a build socket. A signed-in token failure must retry, never silently downgrade the build owner to anonymous.
- Resolve protected project sessions with the same backend bearer token before connecting; ignore late lookups after unmount.
- Persist the server-confirmed project-to-session mapping before canonical route navigation can remount the workspace; the mapping is a reconnect hint, not authorization.
- There is one workspace page and build engine. At desktop widths (md and above, or explicit desktop view), a resizable, collapsible conversation column sits left of the workbench. Build/Files/Plan/Settings/Database/Arcade occupy the right main panel; Logs/History/Debug/Chat/Tasks/Prompts occupy its independently resizable bottom dock. Compact layouts keep tools in the Advanced drawer. No `mode` URL param selects a surface.
- Switching desktop tools must not unmount the preview or discard file edits. Workbench controls reuse current authenticated file/history/settings APIs and the existing session engine; do not restore retired page-level admission or socket logic.
- Desktop builds start on the detailed live task/narration/status view, not the compact progress orb. The bottom activity dock starts collapsed and opens on an explicit tab or expand action; build events must not open it automatically.
- On desktop, Glue summaries and streamed narration belong in the left conversation as boxed updates in chronological order. The right live view keeps concrete tool activity and real task/file/error/credit signals visible instead of replacing them with narration.
- Hide tool-protocol markup in narrator rendering, including legacy replay chunks. Replayed completion/summary events replace an existing current-turn completion rather than append it; collapse consecutive legacy assistant reply copies without deduplicating across user turns. Terminal credit events replace live estimates even when the actual charge is zero.
- The desktop file map projects only observed relative file-tool paths from the existing execution stream. Folder branches represent path hierarchy, not inferred code dependencies; event trails and the moving focus marker follow observed activity and never replay historical snapshots as fresh work. New nodes grow from their folder and layout changes ease without camera rotation. Never render prompt/source/tool-result text as graph markup. Bound visible files/directory depth, honor reduced motion and pause, preserve the Activity view, and reuse the authenticated editor when opening a file. The map never determines build success or changes execution.
- Recent file activity holds its highlight for two seconds, then fades over six seconds; event trails share that window. Completed files retain past-tense labels rather than pretending a tool is still executing.
- The left navbar has one Build menu trigger, with no separate caret. Its choices open a new workspace, existing projects, or GitHub import. Do not add a competing Create sidebar entry. `/create` redirects to `/workspace` and preserves draft/handoff query parameters.
- Homepage/Create drafts open that workspace on every device. Keep private briefs/references in sessionStorage; apply acknowledged model/scaffold choices before one direct initial submission, then consume the draft. Never replay it on reload.
- Desktop and compact model pickers omit provider group headings without changing model IDs, order, availability or routing.
- Keep preview iframe behavior isolated from the parent app and avoid leaking secrets or authenticated cookies into generated content.

## Work Guidance

- Keep workspace UI dense and workflow-first: chat, plan, progress, files, and preview should remain easy to scan while builds stream.
- Avoid large state rewrites unless they reduce real event-handling complexity.
- Treat optimistic UI updates as best-effort; backend/Convex remain source of truth for durable state.
- An incomplete terminal build shows "Build needs attention" while retaining any available preview. Replay and reload must preserve that distinction rather than promote it to successful completion.

## Verification

- Run targeted tests under `app/(app)/workspace/**/__test__` when handlers or state transforms change.
- Run `npm run test:frontend` for shared workspace changes and `npm run build` for route/component boundary changes.

## Child DOX Index

- No child DOX files yet.
