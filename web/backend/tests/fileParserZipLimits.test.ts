/**
 * Office uploads are ZIP containers: a few KB can inflate to gigabytes. The
 * parser checks the archive's declared sizes and entry count before any
 * library decompresses it.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parseFile, MAX_ZIP_UNCOMPRESSED_BYTES, MAX_ZIP_ENTRIES } from '../services/fileParser.js';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');

function zipOf(entries: Array<[string, Buffer]>): Buffer {
  const zip = new AdmZip();
  for (const [name, data] of entries) zip.addFile(name, data);
  return zip.toBuffer();
}

describe('office upload decompression limits', () => {
  it.each(['bomb.docx', 'bomb.xlsx', 'bomb.pptx'])('refuses %s whose contents inflate past the limit', async (name) => {
    const huge = Buffer.alloc(MAX_ZIP_UNCOMPRESSED_BYTES + 1024 * 1024);
    const buf = zipOf([['ppt/slides/slide1.xml', huge]]);
    expect(buf.length).toBeLessThan(1024 * 1024);
    await expect(parseFile(buf, name)).rejects.toThrow(/too large once uncompressed/);
  });

  it('refuses an archive with too many entries', async () => {
    const entries: Array<[string, Buffer]> = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => [`ppt/slides/slide${i}.xml`, Buffer.from('<a:t>x</a:t>')]);
    await expect(parseFile(zipOf(entries), 'many.pptx')).rejects.toThrow(/too many files/);
  });

  it('still parses a normal pptx', async () => {
    const buf = zipOf([['ppt/slides/slide1.xml', Buffer.from('<p:sld><a:t>Hello deck</a:t></p:sld>')]]);
    const parsed: any = await parseFile(buf, 'deck.pptx');
    expect(parsed.content).toContain('Hello deck');
  });

  it('refuses a corrupt archive labelled as docx', async () => {
    await expect(parseFile(Buffer.from('PK\u0003\u0004not really a zip'), 'broken.docx')).rejects.toThrow();
  });
});
