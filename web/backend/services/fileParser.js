/**
 * File Parser Service
 *
 * Extracts content from uploaded files for use as AI context.
 * Supports text/code, images (sharp), PDFs (pdf-parse + pdftoppm), and notebooks.
 * Token counting via tiktoken for accurate context sizing.
 */

import fs from 'fs/promises';
import path from 'path';
import { createLogger } from '../lib/logger.js';

const log = createLogger('FileParser');

// 20MB upload limit
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
// Office formats are ZIP archives; a small upload can inflate to gigabytes
// inside mammoth / SheetJS / adm-zip. Checked before any of them runs.
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 2000;
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

// Token budget for a single attachment
const MAX_ATTACHMENT_TOKENS = 25_000;

// Max chars for text content before truncation check
const MAX_TEXT_CHARS = 200_000;

// PDF magic bytes
const PDF_MAGIC = Buffer.from('%PDF-');

// Image extensions we handle natively
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

// Office document extensions
const OFFICE_EXTS = new Set(['xlsx', 'xls', 'ods', 'docx', 'doc', 'odt', 'pptx', 'ppt', 'odp']);

// Text/code extensions
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'json', 'yaml', 'yml', 'toml', 'ini',
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rb', 'rs', 'go', 'java',
  'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'swift', 'kt', 'scala', 'r',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'sql', 'html', 'htm', 'css', 'scss',
  'sass', 'less', 'xml', 'svg', 'graphql', 'gql', 'proto', 'lua', 'vim',
  'dockerfile', 'makefile', 'env', 'gitignore', 'editorconfig',
]);

let tiktokenEncoder = null;

async function getEncoder() {
  if (tiktokenEncoder) return tiktokenEncoder;
  try {
    const { encoding_for_model } = await import('tiktoken');
    tiktokenEncoder = encoding_for_model('gpt-4');
  } catch {
    // Fallback: rough estimate (1 token ≈ 4 chars)
    tiktokenEncoder = {
      encode: (text) => ({ length: Math.ceil(text.length / 4) }),
      free: () => {},
    };
    log.warn('tiktoken unavailable, using rough estimation');
  }
  return tiktokenEncoder;
}

async function countTokens(text) {
  const enc = await getEncoder();
  const encoded = enc.encode(text);
  const count = encoded.length;
  if (typeof encoded.free === 'function') encoded.free();
  return count;
}

function getExt(filename) {
  return path.extname(filename || '').toLowerCase().replace('.', '');
}

function detectMimeFromBuffer(buf) {
  if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp';
  if (buf.slice(0, 5).equals(PDF_MAGIC)) return 'application/pdf';
  return null;
}

/**
 * Process image buffer: resize if needed, compress within token budget.
 * Mirrors claude-code's maybeResizeAndDownsampleImageBuffer + compressImageBufferWithTokenLimit.
 *
 * Token estimation: base64 chars ÷ 4 chars/token × 0.75 (base64 overhead) ≈ bytes / ~5.3
 * Anthropic vision limit: 1568px per side, ~1600 tokens per 1MP image.
 */
async function processImage(buf, mimeType) {
  const sharp = (await import('sharp')).default;

  const meta = await sharp(buf).metadata();
  const { width = 0, height = 0 } = meta;

  const MAX_DIM = 1568; // Anthropic vision API limit
  const TOKEN_BUDGET = MAX_ATTACHMENT_TOKENS;

  let pipeline = sharp(buf);
  let outputMime = mimeType;

  if (width > MAX_DIM || height > MAX_DIM) {
    pipeline = pipeline.resize(MAX_DIM, MAX_DIM, { fit: 'inside', withoutEnlargement: true });
  }

  // Convert to jpeg for large images
  if (buf.length > 512 * 1024) {
    pipeline = pipeline.jpeg({ quality: 85 });
    outputMime = 'image/jpeg';
  }

  let outBuf = await pipeline.toBuffer();

  // Token budget check: base64 length ÷ 4 ≈ token count (rough)
  const estimatedTokens = Math.ceil(outBuf.toString('base64').length / 4);
  if (estimatedTokens > TOKEN_BUDGET) {
    // Aggressive compression — mirrors claude-code's compressImageBufferWithTokenLimit
    const targetBytes = TOKEN_BUDGET * 3; // each token ≈ 3 base64 chars
    const scaleFactor = Math.sqrt(targetBytes / outBuf.length);
    const newWidth = Math.floor((width || 800) * scaleFactor);
    const newHeight = Math.floor((height || 600) * scaleFactor);

    try {
      outBuf = await sharp(buf)
        .resize(Math.min(newWidth, MAX_DIM), Math.min(newHeight, MAX_DIM), { fit: 'inside', withoutEnlargement: false })
        .jpeg({ quality: 60 })
        .toBuffer();
      outputMime = 'image/jpeg';
    } catch {
      // Fallback: heavy compression
      outBuf = await sharp(buf)
        .resize(400, 400, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 40 })
        .toBuffer();
      outputMime = 'image/jpeg';
    }
  }

  return {
    type: 'image',
    base64: outBuf.toString('base64'),
    mimeType: outputMime,
    originalSize: buf.length,
    dimensions: { width, height },
  };
}

let pdftoppmAvailable;

async function isPdftoppmAvailable() {
  if (pdftoppmAvailable !== undefined) return pdftoppmAvailable;
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const execFileAsync = promisify(execFile);
  try {
    await execFileAsync('pdftoppm', ['-v'], { timeout: 5000 });
    pdftoppmAvailable = true;
  } catch (err) {
    // pdftoppm prints to stderr; non-zero exit can still mean it's available
    pdftoppmAvailable = err.stderr?.length > 0;
  }
  return pdftoppmAvailable;
}

/**
 * Extract PDF pages as JPEG images using pdftoppm (mirrors claude-code's extractPDFPages).
 * Used when pdf-parse gets empty text (scanned/image-only PDFs).
 */
async function extractPDFPagesAsImages(buf, filename) {
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const { mkdtemp, writeFile, readdir, readFile: readFileFs, rm } = await import('fs/promises');
  const { tmpdir } = await import('os');
  const { join } = await import('path');
  const execFileAsync = promisify(execFile);

  const tmpDir = await mkdtemp(join(tmpdir(), 'codebase-pdf-'));
  const inputPath = join(tmpDir, 'input.pdf');

  try {
    await writeFile(inputPath, buf);
    const prefix = join(tmpDir, 'page');

    await execFileAsync('pdftoppm', ['-jpeg', '-r', '100', '-l', '10', inputPath, prefix], {
      timeout: 30_000,
    });

    const entries = await readdir(tmpDir);
    const jpegFiles = entries.filter(f => f.endsWith('.jpg')).sort();

    if (!jpegFiles.length) return null;

    // Return first page as preview image (keep token cost low)
    const firstPage = await readFileFs(join(tmpDir, jpegFiles[0]));
    const sharp = (await import('sharp')).default;
    const compressed = await sharp(firstPage)
      .resize(1200, 1600, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer();

    return {
      type: 'image',
      base64: compressed.toString('base64'),
      mimeType: 'image/jpeg',
      originalSize: buf.length,
      name: `${filename} (page 1 of ${jpegFiles.length})`,
    };
  } catch (err) {
    log.warn('pdftoppm extraction failed', { error: err.message });
    return null;
  } finally {
    rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Extract text from PDF. Primary: pdf-parse. Fallback: pdftoppm→jpeg (scanned PDFs).
 * Last resort: base64 document block for Anthropic/Gemini native PDF support.
 */
async function processPDF(buf, filename) {
  // Validate magic bytes — prevents HTML/garbage renamed to .pdf from poisoning context
  if (!buf.slice(0, 5).equals(PDF_MAGIC)) {
    throw new Error('File does not appear to be a valid PDF');
  }

  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error(`PDF too large (max ${MAX_UPLOAD_BYTES / 1024 / 1024}MB)`);
  }

  // Try pdf-parse first for text extraction
  try {
    const pdfParse = (await import('pdf-parse')).default;
    const data = await pdfParse(buf, { max: 50 }); // max 50 pages
    const text = data.text?.trim();

    if (text && text.length > 50) {
      const tokens = await countTokens(text);
      let finalText = text;

      if (tokens > MAX_ATTACHMENT_TOKENS) {
        const ratio = MAX_ATTACHMENT_TOKENS / tokens;
        finalText = text.slice(0, Math.floor(text.length * ratio)) + '\n\n[Content truncated — PDF too large]';
      }

      return {
        type: 'text',
        content: `[PDF: ${filename}]\n\n${finalText}`,
        mimeType: 'text/plain',
        originalSize: buf.length,
        pageCount: data.numpages,
      };
    }

    // Empty text → scanned/image PDF. Try pdftoppm for visual extraction.
    log.info('pdf-parse returned empty text, trying pdftoppm', { filename });
    if (await isPdftoppmAvailable()) {
      const pageImage = await extractPDFPagesAsImages(buf, filename);
      if (pageImage) return pageImage;
    }
  } catch (err) {
    log.warn('pdf-parse failed', { error: err.message });
    // If it's a scanned PDF, try pdftoppm
    if (await isPdftoppmAvailable()) {
      const pageImage = await extractPDFPagesAsImages(buf, filename);
      if (pageImage) return pageImage;
    }
  }

  // Last resort: return as base64 document block (Anthropic/Gemini natively support this)
  return {
    type: 'document',
    base64: buf.toString('base64'),
    mimeType: 'application/pdf',
    originalSize: buf.length,
  };
}

/**
 * Extract content from a Jupyter notebook.
 */
function processNotebook(buf, filename) {
  let nb;
  try {
    nb = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('Invalid notebook JSON');
  }

  const cells = nb.cells || [];
  const parts = [`# Notebook: ${filename}\n`];

  for (const cell of cells) {
    const src = Array.isArray(cell.source) ? cell.source.join('') : (cell.source || '');
    if (!src.trim()) continue;

    if (cell.cell_type === 'markdown') {
      parts.push(src);
    } else if (cell.cell_type === 'code') {
      parts.push('```python\n' + src + '\n```');
      // Include text outputs
      for (const out of cell.outputs || []) {
        const outText = out.text
          ? (Array.isArray(out.text) ? out.text.join('') : out.text)
          : (out['text/plain'] ? (Array.isArray(out['text/plain']) ? out['text/plain'].join('') : out['text/plain']) : null);
        if (outText?.trim()) {
          parts.push('Output:\n```\n' + outText.trim().slice(0, 500) + '\n```');
        }
      }
    }
  }

  return {
    type: 'text',
    content: parts.join('\n\n'),
    mimeType: 'text/plain',
    originalSize: buf.length,
  };
}

/**
 * Process a text/code file: strip BOM, normalize line endings, token-check.
 */
async function processText(buf, filename, ext) {
  let text = buf.toString('utf8');

  // Strip BOM
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

  // Normalize CRLF
  text = text.replace(/\r\n/g, '\n');

  // Hard char cap before token check
  if (text.length > MAX_TEXT_CHARS) {
    text = text.slice(0, MAX_TEXT_CHARS) + '\n\n[Content truncated]';
  }

  const tokens = await countTokens(text);
  if (tokens > MAX_ATTACHMENT_TOKENS) {
    const ratio = MAX_ATTACHMENT_TOKENS / tokens;
    text = text.slice(0, Math.floor(text.length * ratio)) + '\n\n[Content truncated — file too large]';
  }

  const label = ext ? `[${ext.toUpperCase()}: ${filename}]` : `[File: ${filename}]`;
  return {
    type: 'text',
    content: `${label}\n\n${text}`,
    mimeType: 'text/plain',
    originalSize: buf.length,
  };
}

/**
 * Extract text from Excel/spreadsheet files using SheetJS.
 * Each sheet is rendered as a CSV block with a header.
 */
async function processSpreadsheet(buf, filename, ext) {
  const XLSX = (await import('xlsx')).default;
  const workbook = XLSX.read(buf, { type: 'buffer', cellDates: true });

  const parts = [`[${ext.toUpperCase()}: ${filename}]\n`];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
    if (!csv.trim()) continue;
    // Truncate individual sheets that are enormous
    const truncated = csv.length > 50_000 ? csv.slice(0, 50_000) + '\n... (truncated)' : csv;
    parts.push(`### Sheet: ${sheetName}\n\`\`\`csv\n${truncated}\n\`\`\``);
  }

  const content = parts.join('\n\n');
  return processText(Buffer.from(content), filename, ext);
}

/**
 * Extract slide text from PPTX by reading the XML directly (no dedicated lib needed).
 * PPTX is a ZIP; slides live at ppt/slides/slide*.xml.
 */
async function processPptx(buf, filename) {
  const { createRequire } = await import('module');
  const require = createRequire(import.meta.url);
  const AdmZip = require('adm-zip');

  let zip;
  try {
    zip = new AdmZip(buf);
  } catch {
    throw new Error('Could not open PPTX file — may be corrupted');
  }

  const slideEntries = zip.getEntries()
    .filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e.entryName))
    .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }));

  if (!slideEntries.length) throw new Error('No slides found in PPTX');

  const parts = [`[PPTX: ${filename}]\n`];

  for (let i = 0; i < slideEntries.length; i++) {
    const xml = slideEntries[i].getData().toString('utf8');
    // Extract all <a:t> text nodes
    const texts = [...xml.matchAll(/<a:t[^>]*>([^<]+)<\/a:t>/g)]
      .map(m => m[1].trim())
      .filter(Boolean);
    if (texts.length) {
      parts.push(`### Slide ${i + 1}\n${texts.join(' ')}`);
    }
  }

  const content = parts.join('\n\n');
  return processText(Buffer.from(content), filename, 'pptx');
}

/**
 * Extract text from Word (.docx) files using mammoth.
 */
async function processDocx(buf, filename) {
  const mammoth = (await import('mammoth')).default;
  const result = await mammoth.extractRawText({ buffer: buf });
  const text = result.value?.trim();
  if (!text) throw new Error('No text content found in document');
  return processText(Buffer.from(`[DOCX: ${filename}]\n\n${text}`), filename, 'docx');
}

/**
 * Refuse a ZIP-based upload whose central directory declares more than
 * MAX_ZIP_ENTRIES files or MAX_ZIP_UNCOMPRESSED_BYTES in total. Reading the
 * directory does not inflate anything.
 */
async function assertZipWithinLimits(buf) {
  if (!buf.subarray(0, 4).equals(ZIP_SIGNATURE)) return; // not a ZIP (e.g. legacy .xls)
  const { createRequire } = await import('module');
  const require = createRequire(import.meta.url);
  const AdmZip = require('adm-zip');
  let entries;
  try {
    entries = new AdmZip(buf).getEntries();
  } catch {
    throw new Error('Could not open the file — it may be corrupted');
  }
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`File contains too many files (max ${MAX_ZIP_ENTRIES})`);
  }
  let total = 0;
  for (const entry of entries) {
    total += Math.max(0, Number(entry.header?.size) || 0);
    if (total > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error(`File is too large once uncompressed (max ${MAX_ZIP_UNCOMPRESSED_BYTES / 1024 / 1024}MB)`);
    }
  }
}

/**
 * Parse an uploaded file buffer and return a structured attachment.
 *
 * @param {Buffer} buf - File contents
 * @param {string} filename - Original filename
 * @param {string} [declaredMime] - MIME type declared by the upload (may be wrong)
 * @returns {Promise<object>} Structured attachment ready for AI context
 */
export async function parseFile(buf, filename, declaredMime = '') {
  if (!buf || buf.length === 0) {
    throw new Error('Empty file');
  }

  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File too large (max ${MAX_UPLOAD_BYTES / 1024 / 1024}MB)`);
  }

  const ext = getExt(filename);
  const detectedMime = detectMimeFromBuffer(buf);
  const effectiveMime = detectedMime || declaredMime;

  // Notebook
  if (ext === 'ipynb') {
    return processNotebook(buf, filename);
  }

  // PDF — detect by magic bytes OR extension
  if (detectedMime === 'application/pdf' || ext === 'pdf') {
    return processPDF(buf, filename);
  }

  // Image — detect by magic bytes OR extension
  if (detectedMime?.startsWith('image/') || IMAGE_EXTS.has(ext)) {
    const mime = effectiveMime?.startsWith('image/') ? effectiveMime : `image/${ext || 'png'}`;
    return processImage(buf, mime);
  }

  if (OFFICE_EXTS.has(ext)) await assertZipWithinLimits(buf);

  // Word documents
  if (ext === 'docx' || ext === 'doc' || ext === 'odt') {
    if (ext === 'doc') throw new Error('.doc (legacy Word) is not supported — please save as .docx');
    if (ext === 'odt') throw new Error('.odt is not supported — please save as .docx');
    return processDocx(buf, filename);
  }

  // Spreadsheets
  if (['xlsx', 'xls', 'ods'].includes(ext)) {
    return processSpreadsheet(buf, filename, ext);
  }

  // PowerPoint — extract slide text via PPTX XML (no mammoth equivalent)
  if (ext === 'pptx' || ext === 'ppt') {
    if (ext === 'ppt') throw new Error('.ppt (legacy PowerPoint) is not supported — please save as .pptx');
    return processPptx(buf, filename);
  }

  // Text/code — by extension OR text/* MIME
  if (TEXT_EXTS.has(ext) || effectiveMime?.startsWith('text/') || ext === '') {
    return processText(buf, filename, ext);
  }

  // Unknown — try as UTF-8 text, fall back to error
  try {
    const sample = buf.slice(0, 512).toString('utf8');
    // Check for null bytes (binary indicator)
    if (sample.includes('\x00')) {
      throw new Error(`Unsupported binary file type: ${ext || 'unknown'}`);
    }
    return processText(buf, filename, ext);
  } catch {
    throw new Error(`Unsupported file type: .${ext || 'unknown'}`);
  }
}
