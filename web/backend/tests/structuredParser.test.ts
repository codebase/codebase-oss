import { describe, expect, it } from 'vitest';
import { StreamingMessageParser } from '../agent/structuredParser.js';

type Event = { name: string; payload: any };

function collect() {
  const events: Event[] = [];
  const push = (name: string) => (payload: any) => events.push({ name, payload });
  const parser = new StreamingMessageParser({
    callbacks: {
      onArtifactOpen: push('onArtifactOpen'),
      onArtifactClose: push('onArtifactClose'),
      onActionOpen: push('onActionOpen'),
      onActionStream: push('onActionStream'),
      onActionClose: push('onActionClose'),
    },
  });
  return { parser, events };
}

describe('StreamingMessageParser', () => {
  it('is a no-op on text without any markup', () => {
    const { parser, events } = collect();
    const out = parser.parse('p1', 'hello world, nothing to see here.');
    expect(out).toBe('hello world, nothing to see here.');
    expect(events).toEqual([]);
  });

  it('strips a full artifact block with self-closing actions', () => {
    const { parser, events } = collect();
    const input =
      'Before.\n' +
      '<cbArtifact id="plan-1" title="Planned">\n' +
      '<cbAction type="file" filePath="a.ts"/>\n' +
      '<cbAction type="file" filePath="b.ts"/>\n' +
      '</cbArtifact>\n' +
      'After.';

    const out = parser.parse('p1', input);
    expect(out).not.toContain('<cbArtifact');
    expect(out).not.toContain('<cbAction');
    expect(out.startsWith('Before.')).toBe(true);
    expect(out.trimEnd().endsWith('After.')).toBe(true);

    const names = events.map((e) => e.name);
    expect(names).toEqual([
      'onArtifactOpen',
      'onActionOpen',
      'onActionClose',
      'onActionOpen',
      'onActionClose',
      'onArtifactClose',
    ]);

    const opens = events.filter((e) => e.name === 'onActionOpen');
    expect(opens[0].payload.action.filePath).toBe('a.ts');
    expect(opens[1].payload.action.filePath).toBe('b.ts');
    expect(opens[0].payload.artifactId).toBe('plan-1');
  });

  it('matches byte-for-byte output when fed full vs in 10 chunks', () => {
    const fullInput =
      'I will refactor three files.\n' +
      '<cbArtifact id="x" title="T">\n' +
      '<cbAction type="file" filePath="one.ts"/>\n' +
      '<cbAction type="file" filePath="two.ts"/>\n' +
      '<cbAction type="file" filePath="three.ts"/>\n' +
      '</cbArtifact>\n' +
      'Now executing...';

    const { parser: full } = collect();
    const whole = full.parse('p', fullInput);

    const { parser: chunked } = collect();
    let acc = '';
    let last = '';
    const step = Math.ceil(fullInput.length / 10);
    for (let i = 0; i < fullInput.length; i += step) {
      acc += fullInput.slice(i, i + step);
      last = chunked.parse('p', acc);
    }
    expect(last).toBe(whole);
  });

  it('buffers a partial artifact tag split across chunks', () => {
    const { parser, events } = collect();
    const first = parser.parse('p', 'hi <cbArt');
    expect(first).toBe('hi '); // must not leak the half-tag
    expect(events).toEqual([]);

    const second = parser.parse('p', 'hi <cbArtifact id="a" title="t">');
    expect(second).toBe('hi ');
    expect(events.map((e) => e.name)).toEqual(['onArtifactOpen']);

    const third = parser.parse(
      'p',
      'hi <cbArtifact id="a" title="t"><cbAction type="file" filePath="z.ts"/></cbArtifact>!',
    );
    expect(third).toBe('hi !');
  });

  it('streams action body content incrementally for non-self-closing actions', () => {
    const { parser, events } = collect();
    parser.parse('p', '<cbArtifact id="a" title="t"><cbAction type="shell">npm ');
    parser.parse('p', '<cbArtifact id="a" title="t"><cbAction type="shell">npm run ');
    parser.parse('p', '<cbArtifact id="a" title="t"><cbAction type="shell">npm run build');
    parser.parse(
      'p',
      '<cbArtifact id="a" title="t"><cbAction type="shell">npm run build</cbAction></cbArtifact>',
    );

    const streams = events.filter((e) => e.name === 'onActionStream');
    expect(streams.length).toBeGreaterThan(0);
    const close = events.find((e) => e.name === 'onActionClose');
    expect(close?.payload.action.content).toBe('npm run build');
  });

  it('decodes escaped delimiters in attribute values', () => {
    const { parser, events } = collect();
    parser.parse(
      'p',
      '<cbArtifact id="a" title="&lt;weird&gt;"><cbAction type="file" filePath="x.ts"/></cbArtifact>',
    );
    const open = events.find((e) => e.name === 'onArtifactOpen');
    expect(open?.payload.title).toBe('<weird>');
  });

  it('interleaves text before, between, and after an artifact', () => {
    const { parser } = collect();
    const out = parser.parse(
      'p',
      'pre <cbArtifact id="a" title="t"><cbAction type="file" filePath="x.ts"/></cbArtifact> post',
    );
    expect(out).toBe('pre  post');
  });

  it('tolerates unclosed artifact at end of stream in stripArtifacts', () => {
    const raw = 'intro <cbArtifact id="a" title="t"><cbAction type="file" filePath="z.ts"/> trailing';
    const stripped = StreamingMessageParser.stripArtifacts(raw);
    // Unclosed artifact is preserved verbatim — never silently lose text.
    expect(stripped).toContain('intro ');
    expect(stripped).toContain('trailing');
  });

  it('stripArtifacts removes complete blocks for persistence', () => {
    const raw =
      'A\n<cbArtifact id="a" title="t"><cbAction type="file" filePath="z.ts"/></cbArtifact>\nB';
    expect(StreamingMessageParser.stripArtifacts(raw)).toBe('A\n\nB');
  });

  it('reset() clears per-part state so a new stream starts fresh', () => {
    const { parser, events } = collect();
    parser.parse('p', '<cbArtifact id="a" title="t">');
    parser.reset();
    // After reset, the same partId resumes from position 0 on TEXT state.
    const out = parser.parse('p', 'plain text');
    expect(out).toBe('plain text');
    // No extra open events from the reset stream.
    expect(events.filter((e) => e.name === 'onArtifactOpen').length).toBe(1);
  });

  it('handles multiple artifacts in the same part', () => {
    const { parser, events } = collect();
    parser.parse(
      'p',
      'one <cbArtifact id="a" title="t1"><cbAction type="file" filePath="x.ts"/></cbArtifact>' +
        ' two <cbArtifact id="b" title="t2"><cbAction type="file" filePath="y.ts"/></cbArtifact> end',
    );
    const opens = events.filter((e) => e.name === 'onArtifactOpen').map((e) => e.payload.id);
    expect(opens).toEqual(['a', 'b']);
  });
});
