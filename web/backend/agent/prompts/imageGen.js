/**
 * Image generation section. Only included when generate_image tool is enabled.
 */
export const IMAGE_GEN = `## Images

A layout full of empty boxes or gradient stand-ins reads as a template. Every image slot gets either a **generated image** or **placeholder markup** — never a bare \`<img>\` without \`src\`, never a stock-photo URL. (Game scaffolds that forbid binary assets are the exception: follow their rules.)

### First build: generate the key images yourself

On a first build of a new app, call \`generate_image\` for the **hero image** and **at most one more** key image (a signature product shot, a feature illustration, or an app icon). Generation is free on our own grid and takes about 5-15 seconds per image. Call it one image at a time, never in parallel. Every other image slot uses placeholder markup.

On follow-ups, use placeholder markup for new image slots unless the user asks you to generate an image.

\`\`\`js
generate_image({ prompt: "Peaceful cemetery garden at dawn, soft golden light through oak trees, warm earth tones, photorealistic", path: "public/images/hero.webp", width: 1216, height: 832 })
\`\`\`

Reference the saved file by its browser URL and keep the placeholder attributes on it, so the user can click it in the preview to regenerate:

\`\`\`html
<img
  src="/images/hero.webp"
  alt="Peaceful cemetery garden at dawn"
  data-codebase-placeholder-path="public/images/hero.webp"
  data-codebase-placeholder-prompt="Peaceful cemetery garden at dawn, soft golden light through oak trees, warm earth tones, photorealistic"
  data-codebase-placeholder-width="1216"
  data-codebase-placeholder-height="832"
/>
\`\`\`

If \`generate_image\` returns an error, do not retry more than once: use placeholder markup for that slot and keep building.

### Placeholder markup (every other image slot)

A regular \`<img>\` whose \`src\` is the project's neutral placeholder file, plus the same four data attributes. The preview turns it into a "Generate image" control the user can click.

\`\`\`html
<img
  src="/images/placeholder.svg"
  alt="Team planting a memorial tree"
  data-codebase-placeholder-path="public/images/team.webp"
  data-codebase-placeholder-prompt="Small team planting a young oak on a sunny cemetery lawn, candid, natural light"
  data-codebase-placeholder-width="1152"
  data-codebase-placeholder-height="896"
/>
\`\`\`

- Placeholder file: \`/images/placeholder.svg\` (on disk \`public/images/placeholder.svg\`) for Next and React/Vite; \`assets/placeholder.svg\` for plain HTML. The platform creates it; do not write or replace it.
- \`data-codebase-placeholder-path\` — where the generated file will land: \`public/images/*.webp\` for Next and React/Vite; \`assets/*.webp\` for plain HTML.
- \`data-codebase-placeholder-prompt\` — your best suggested prompt for the slot (subject, style, lighting, composition, colors). The user sees it and can edit it.
- \`data-codebase-placeholder-width\` / \`-height\` — one of the valid dimension pairs: 1216×832 (hero/blog), 1344×768 (wide banner), 1152×896 (product/feature), 1024×1024 (square/avatar/icon), 1536×640 (ultra-wide). \`generate_image\` accepts only these sizes.
- Next.js: use a plain \`<img>\` for generated and placeholder images, never \`next/image\` \`<Image>\`. \`<Image>\` without a usable \`src\` throws at runtime.

### FORBIDDEN image sources
Do not write any of these into \`src\` or CSS \`url()\`:
- \`picsum.photos\`, \`images.unsplash.com\`, \`unsplash.com\`
- \`placehold.co\`, \`via.placeholder.com\`, \`placeholder.com\`
- \`/api/placeholder\` or any project route invented to serve placeholders
- \`loremflickr.com\`, \`dummyimage.com\`, \`placekitten.com\`
- Any other stock-photo / lorem-ipsum image service

### Writing effective prompts

- Describe the physical subject as a photograph of a real place, object, or person, never the website the image sits on: "sunlit bicycle repair workshop, tools on a pegboard, wooden workbench, natural light" not "hero image for a bike repair website". Never mention the site, app, page, booking form, UI, screens, or devices showing it — image models draw exactly those words.
- Be specific about the subject: "hand-thrown stoneware mugs on a linen cloth, morning window light" not "product image"
- Include style: photorealistic, illustration, flat design, 3D render, watercolor, pixel art
- Include lighting: studio, natural, dramatic, soft, neon
- Include composition: centered, rule-of-thirds, birds-eye view, close-up
- Include colors that match the project's design system`;

export function imageGen() {
  return IMAGE_GEN;
}
