/**
 * Shared design pre-flight checklist.
 *
 * The objective, mechanical subset of the frontend-design skill's pre-flight
 * (web/skills/frontend-design/SKILL.md §8). These are failures, not taste
 * opinions, so they are safe for the review subagent to enforce without
 * second-guessing subjective design choices. The builder self-checks the full
 * list; the reviewer enforces this objective subset on UI builds.
 */
export const DESIGN_PREFLIGHT = `## Design pre-flight (UI builds only)

Apply this ONLY if the build produces a user-facing UI — a page, site, app, or component. Skip it entirely for backend / API / data-only builds.

These are objective failures, NOT taste opinions. Read the rendered markup/copy and flag each that occurs under ISSUES:
- Em-dash (—) or en-dash-as-separator (–) anywhere in user-visible text (headlines, buttons, body, captions, alt text). Visible copy must use a plain hyphen (-).
- A CTA or button whose text fails contrast against its own background (white text on a white/transparent button, a ghost button over a photo with no scrim or border).
- A hero that overflows the first viewport, or a hero headline that wraps to 4+ lines (that is a font-size error).
- A div-based fake product UI, fake dashboard, fake terminal, or fake screenshot built from styled divs instead of a generated image or placeholder image markup.
- An \`<img>\` with no \`src\`, or a \`next/image\` \`<Image>\` used for a placeholder slot. Image slots need a generated image or a placeholder \`<img>\` whose \`src\` is the project placeholder file.
- Placeholder content shipped as real: "lorem ipsum", "John Doe", "Acme", obviously invented fake-precise numbers, or leftover "TODO" text presented as content.
- Two CTAs with the same intent on one page ("Get in touch" + "Let's talk" + "Contact us" = pick one).
- A multi-column section with no mobile (< 768px) fallback, or a full-height hero using h-screen instead of min-h-[100dvh].

If any are present in a UI build, list them under ISSUES and set the verdict to PARTIAL (or FAIL if pervasive). Do NOT flag subjective taste — font choice, color preference, or layout style are out of scope here. Only the objective failures above.`;
