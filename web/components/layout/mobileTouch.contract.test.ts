import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Contracts for the touch/mobile layout rules. Each assertion here stands in
 * for a defect found by driving the real app at phone viewports
 * (`scripts/mobile-e2e.mjs`, `scripts/mobile-flows.mjs`); the browser suites
 * catch regressions but need a running server, so the invariants that are
 * visible in the source are pinned here too.
 */
const web = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');

describe('touch hardening reaches non-iOS devices', () => {
  const globals = read('styles/globals.css');
  const platform = read('components/providers/PlatformClass.tsx');

  it('marks every coarse-pointer device, not just iOS user agents', () => {
    // `.is-ios` is a UA sniff, so Android phones inherited the desktop
    // treatment: 13-15px form fields and no 44px tap targets anywhere.
    expect(platform).toMatch(/maxTouchPoints\s*>\s*0/);
    expect(platform).toContain("matchMedia('(pointer: coarse)')");
    expect(platform).toContain("classList.add('is-touch')");
  });

  it('applies the 44px tap target rule to .is-touch', () => {
    expect(globals).toMatch(/\.is-touch button:not\(\[data-compact\]\)[\s\S]*?min-height:\s*44px/);
  });

  it('floors touch input font size at 16px', () => {
    expect(globals).toMatch(/\.is-touch input[\s\S]*?font-size:\s*max\(16px, 1rem\) !important/);
  });

  it('gives the burger a 44px hit area without resizing the glyph', () => {
    // The 44px rule deliberately exempts .mantine-Burger-root to keep dense
    // toolbars intact, which left the only mobile nav control at 28-34px.
    expect(globals).toMatch(/\.is-touch \.mantine-Burger-root::after[\s\S]*?width:\s*44px/);
    expect(globals).toMatch(/\.is-touch \.mantine-Burger-root::after[\s\S]*?height:\s*44px/);
  });
});

describe('fixed consent banner cannot bury page content', () => {
  const globals = read('styles/globals.css');
  const consent = read('components/providers/ConsentGatedAnalytics.tsx');
  const appLayout = read('components/layout/AppLayout.tsx');

  it('publishes the banner height while the banner is mounted', () => {
    expect(consent).toContain("setProperty('--consent-banner-h'");
    expect(consent).toContain("setAttribute('data-consent-banner'");
    // and takes it away again, or every later page reserves dead space
    expect(consent).toContain("removeAttribute('data-consent-banner')");
  });

  it('reserves the space on body-scrolled pages', () => {
    expect(globals).toMatch(/html\[data-consent-banner\] body[\s\S]*?padding-bottom:\s*var\(--consent-banner-h/);
  });

  it('subtracts it from full-height shells instead of padding them', () => {
    expect(appLayout).toContain('calc(100dvh - var(--consent-banner-h, 0px))');
  });

  it('keeps the banner dismissable with real touch targets', () => {
    expect(consent.match(/minHeight: 44/g) ?? []).toHaveLength(2);
  });
});

describe('full-height shells use dvh, not vh', () => {
  it('does not reintroduce 100vh in the app shell', () => {
    // 100vh is the *large* viewport on mobile Safari, so a full-height shell
    // hides its bottom row behind the dynamic toolbar. Matched as a CSS value
    // rather than a bare substring so the comments explaining that can say it.
    const usesVh = /(height|inset|top|bottom)\s*:\s*[^;'"\n]*\b100vh\b/;
    expect(read('components/layout/AppLayout.tsx')).not.toMatch(usesVh);
  });
});

describe('workspace composer and model picker on touch', () => {
  it('does not hand the model picker an editable input on touch', () => {
    // An editable input on a phone drops a caret in the trigger and raises
    // the keyboard over the list; compact screens get a native <select>.
    const bar = read('app/(app)/workspace/components/CenteredPromptBar.tsx');
    expect(bar).toMatch(/useMediaQuery\("\(max-width: 48em\)"\)/);
    expect(bar).toMatch(/isCompact \? \(/);
    expect(bar).toMatch(/<select\s+aria-label=\{t\("selectAiModel"\)\}/);
  });
});

describe('create page fits a phone viewport', () => {
  const css = read('app/(app)/(shell)/create/create.css');

  it('pins the grid track to a zero minimum', () => {
    // An implicit `auto` track floors at the stage's min-content width, and
    // .create-suggestions is a nowrap strip ~600px wide — that pushed the
    // headline, composer and CTA off-screen on every phone.
    expect(css).toMatch(/\.create-page\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(css).toMatch(/\.create-stage\s*\{[\s\S]*?min-width:\s*0/);
  });

  it('gives the submit its own row on phones', () => {
    const mobile = css.slice(css.indexOf('@media (max-width: 620px)'));
    expect(mobile).toMatch(/\.create-composer-footer\s*\{[\s\S]*?flex-wrap:\s*wrap/);
    expect(mobile).toMatch(/\.create-submit\s*\{[\s\S]*?flex:\s*1 0 100%/);
    expect(mobile).toMatch(/\.create-submit\s*\{[\s\S]*?height:\s*44px/);
  });
});
