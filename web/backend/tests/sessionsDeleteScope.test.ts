/** Session delete removes a directory recursively; it must be the caller's own project. */
import { describe, expect, it } from 'vitest';
describe('ownedProjectDir (session delete scope)', async () => {
  // @ts-ignore — JS module
  const { ownedProjectDir } = await import('../routes/sessions.js');
  const base = '/srv/codebase/generated-projects';
  it('accepts a project inside the caller folder', () => {
    expect(ownedProjectDir('alice@x.com', `${base}/alice@x.com/app-123`, base)).toBe(`${base}/alice@x.com/app-123`);
  });
  it.each([
    [`${base}/bob@x.com/app-9`, 'another user'],
    [`${base}/alice@x.com`, 'the whole user folder'],
    [`${base}`, 'the base folder'],
    [`/etc`, 'outside the base'],
    [`${base}/alice@x.com/../bob@x.com/app`, 'dot-dot escape'],
  ])('refuses %s (%s)', (candidate) => {
    expect(ownedProjectDir('alice@x.com', candidate, base)).toBeNull();
  });
  it('refuses a userId that climbs out of the base', () => {
    expect(ownedProjectDir('../other', `${base}/other/app`, base)).toBeNull();
  });
});
