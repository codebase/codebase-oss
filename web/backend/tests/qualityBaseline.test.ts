import { describe, expect, it } from 'vitest';

import {
  findingSignatures,
  nextQualityBaseline,
  partitionByBaseline,
  preExistingQualityWarnings,
  qualityBaselineFrom,
  // @ts-expect-error - plain JS module
} from '../agent/repair/qualityBaseline.js';

const overflow = ({ px = 476, route = '', element = 'div.hero > div.grid', port = 3001 } = {}) => (
  'Browser preview check failed: browser-layout-quality-error — '
  + `mobile horizontal overflow at http://127.0.0.1:${port}/preview/c1b816a0/${route}: document scrollWidth is ${px}px in a 375px viewport; `
  + 'fix content width instead of relying on horizontal scroll. '
  + `Widest visible element: ${element} extends ${px - 375}px past the right edge.`
);

describe('findingSignatures', () => {
  it('drops measured numbers and the preview origin', () => {
    expect(findingSignatures(overflow())).toEqual([
      'browser-layout-quality-error|mobile horizontal overflow at /: document scrollwidth is # in a # viewport; '
      + 'fix content width instead of relying on horizontal scroll. widest visible element: div.hero > div.grid extends # past the right edge.',
    ]);
  });

  it('matches the same overflow at different pixel values and ports', () => {
    expect(findingSignatures(overflow({ px: 476 }))).toEqual(findingSignatures(overflow({ px: 512, port: 4100 })));
  });

  it('distinguishes a different route', () => {
    expect(findingSignatures(overflow({ route: 'pricing' }))).not.toEqual(findingSignatures(overflow()));
  });

  it('keeps digits that identify a route or selector', () => {
    expect(findingSignatures(overflow({ route: 'items/2' }))).not.toEqual(findingSignatures(overflow({ route: 'items/3' })));
    expect(findingSignatures(overflow({ element: 'li:nth-child(2)' })))
      .not.toEqual(findingSignatures(overflow({ element: 'li:nth-child(3)' })));
  });

  it('distinguishes a different element', () => {
    expect(findingSignatures(overflow({ element: 'header > button.toggle' })))
      .not.toEqual(findingSignatures(overflow()));
  });

  it('distinguishes a different check kind with the same evidence', () => {
    const evidence = overflow().split(' — ')[1];
    expect(findingSignatures(`Browser preview check failed: browser-interaction-error — ${evidence}`))
      .not.toEqual(findingSignatures(overflow()));
  });

  it('gives one signature per evidence line', () => {
    const warning = `${overflow()}\nmobile clipped content at http://127.0.0.1:3001/preview/x/: nav.menu extends 40px past the right edge of a 375px viewport.`;
    expect(findingSignatures(warning)).toHaveLength(2);
  });

  it('signs non-browser warnings as whole lines', () => {
    expect(findingSignatures('npm run build failed: exit 1 after 3200ms')).toEqual([
      'validation|npm run build failed: exit # after #',
    ]);
    expect(findingSignatures('')).toEqual([]);
  });
});

describe('partitionByBaseline', () => {
  const baseline = qualityBaselineFrom([overflow()], 1);

  it('classifies a finding with a baseline signature as pre-existing', () => {
    expect(partitionByBaseline([overflow({ px: 490 })], baseline)).toEqual({
      preExisting: [overflow({ px: 490 })],
      introduced: [],
    });
  });

  it('classifies new findings as introduced', () => {
    const runtime = 'Browser preview check failed: browser-runtime-error — TypeError: x is undefined';
    expect(partitionByBaseline([overflow(), runtime], baseline)).toEqual({
      preExisting: [overflow()],
      introduced: [runtime],
    });
  });

  it('treats a warning with any unknown evidence line as introduced', () => {
    const mixed = `${overflow()}\nmobile clipped content at http://127.0.0.1:3001/preview/x/: header > button.toggle extends 40px past the right edge of a 375px viewport.`;
    expect(partitionByBaseline([mixed], baseline).introduced).toEqual([mixed]);
  });

  it('introduces everything without a usable baseline', () => {
    expect(partitionByBaseline([overflow()], null).introduced).toEqual([overflow()]);
    expect(partitionByBaseline([overflow()], { version: 99, signatures: baseline.signatures }).introduced)
      .toEqual([overflow()]);
  });

  describe('a known finding that changed size', () => {
    // 476px wide: the widest element extends 101px past a 375px viewport.
    const recorded = qualityBaselineFrom([overflow({ px: 476 })], 1);

    it('stays pre-existing when the measurements are unchanged', () => {
      expect(partitionByBaseline([overflow({ px: 476 })], recorded).preExisting).toEqual([overflow({ px: 476 })]);
    });

    it('stays pre-existing when it got better', () => {
      expect(partitionByBaseline([overflow({ px: 400 })], recorded).preExisting).toEqual([overflow({ px: 400 })]);
    });

    it('tolerates measurement noise inside the 25% band', () => {
      // 490px: 115px past the edge, +14% on the most sensitive number.
      expect(partitionByBaseline([overflow({ px: 490 })], recorded).preExisting).toEqual([overflow({ px: 490 })]);
    });

    it('is introduced once any measurement is more than 25% worse', () => {
      // The same element on the same route, but the overflow is now 825px.
      expect(partitionByBaseline([overflow({ px: 1200 })], recorded)).toEqual({
        preExisting: [],
        introduced: [overflow({ px: 1200 })],
      });
    });

    it('matches on signature alone against a baseline recorded without measurements', () => {
      const legacy = { version: 1, signatures: recorded.signatures, recordedAt: 1 };
      expect(partitionByBaseline([overflow({ px: 1200 })], legacy).preExisting).toEqual([overflow({ px: 1200 })]);
    });
  });
});

describe('qualityBaselineFrom', () => {
  it('stores unique signatures with the largest measurements seen behind each', () => {
    const [signature] = findingSignatures(overflow());
    expect(qualityBaselineFrom([overflow(), overflow({ px: 500 })], 7)).toEqual({
      version: 1,
      signatures: [signature],
      magnitudes: { [signature]: [500, 375, 125] },
      recordedAt: 7,
    });
  });

  it('records no measurements for findings without numbers', () => {
    expect(qualityBaselineFrom(['Browser preview check failed: browser-runtime-error — TypeError: x is undefined'], 7).magnitudes)
      .toEqual({});
  });
});

describe('nextQualityBaseline', () => {
  it('records a delivered first build’s unresolved findings', () => {
    expect(nextQualityBaseline({
      isFollowUp: false,
      deliverable: true,
      validationResult: { valid: false, warnings: [overflow()] },
    }, 1).signatures).toEqual(findingSignatures(overflow()));
  });

  it('records nothing for a clean or undeliverable build', () => {
    expect(nextQualityBaseline({ isFollowUp: false, deliverable: true, validationResult: { valid: true, warnings: ['lint note'] } }, 1).signatures).toEqual([]);
    expect(nextQualityBaseline({ isFollowUp: false, deliverable: false, validationResult: { valid: false, warnings: [overflow()] } }, 1).signatures).toEqual([]);
  });

  it('carries a follow-up’s pre-existing findings forward', () => {
    expect(nextQualityBaseline({
      isFollowUp: true,
      deliverable: true,
      validationResult: { valid: true, warnings: [overflow()], preExistingWarnings: [overflow()] },
    }, 1).signatures).toEqual(findingSignatures(overflow()));
  });
});

describe('preExistingQualityWarnings', () => {
  it('maps pre-existing overflow to the viewport note', () => {
    expect(preExistingQualityWarnings([overflow()])).toEqual([
      { code: 'browser-viewport-overflow', evidence: overflow().split(' — ')[1] },
    ]);
  });
});
