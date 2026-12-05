import { describe, expect, it } from 'vitest';
import { CAST_TEXT_MAX, farcasterComposeUrl, shareLinks, shareText, xPostUrl } from './baseLaunch';

const LIVE = 'https://p1.codebase.guru';

describe('baseLaunch share surfaces', () => {
  it('writes a truthful one-line share text from the listing name and tagline', () => {
    expect(shareText({ name: 'Tip Jar', tagline: 'Pay on Base' })).toBe('Tip Jar is live on Base. Pay on Base.');
    expect(shareText({ name: 'Tip Jar', tagline: 'Play and score on Base!' })).toBe('Tip Jar is live on Base. Play and score on Base.');
    expect(shareText({ name: '  Tip Jar ', tagline: null })).toBe('Tip Jar is live on Base.');
    expect(shareText({ name: '' })).toBe('My Base app is live on Base.');
    const long = shareText({ name: 'A'.repeat(400), tagline: 'x' });
    expect(long.length).toBeLessThanOrEqual(CAST_TEXT_MAX);
    expect(long.endsWith('…')).toBe(true);
  });

  it('builds the Farcaster compose intent with the live URL as an embed, and the X intent with it as url', () => {
    const text = 'Tip Jar is live on Base. Pay on Base.';
    expect(farcasterComposeUrl({ text, embed: LIVE })).toBe(
      `https://farcaster.xyz/~/compose?text=${encodeURIComponent(text)}&embeds[]=${encodeURIComponent(LIVE)}`,
    );
    expect(xPostUrl({ text, url: LIVE })).toBe(
      `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(LIVE)}`,
    );
    // Characters that would break the query string are encoded, never passed raw.
    const spicy = farcasterComposeUrl({ text: 'a&b=c #d', embed: `${LIVE}/?x=1&y=2` });
    expect(spicy).not.toMatch(/[ #]/);
    expect(new URL(spicy).searchParams.get('text')).toBe('a&b=c #d');
    expect(new URL(spicy).searchParams.get('embeds[]')).toBe(`${LIVE}/?x=1&y=2`);
  });

  it('derives both links from one text', () => {
    const links = shareLinks({ name: 'Tip Jar', tagline: 'Pay on Base', url: LIVE });
    expect(links.text).toBe('Tip Jar is live on Base. Pay on Base.');
    expect(new URL(links.farcaster).searchParams.get('text')).toBe(links.text);
    expect(new URL(links.x).searchParams.get('url')).toBe(LIVE);
  });
});
