/**
 * File Upload Route
 *
 * POST /api/upload — accept multipart file, parse content, return attachment struct.
 * The frontend attaches the returned object to the next WS message as `attachments`.
 */

import express from 'express';
import path from 'path';
import { createRequire } from 'module';
import { parseFile, MAX_UPLOAD_BYTES } from '../services/fileParser.js';

const require = createRequire(import.meta.url);
const multer = require('multer');
import { createLogger } from '../lib/logger.js';
import { requireAuthOrSession } from './oauth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { publishMediaToCdn } from '../services/cdnPublishService.js';

const router = express.Router();
const log = createLogger('UploadRoute');

// Borrowed from claude-code's bridge/inboundAttachments.ts. The original
// filename is shown back to the agent in the parsed attachment payload —
// path components and shell-special chars in there can be smuggled into
// later tool invocations (read_file, shell, model prompts). Strip path
// segments and clamp to filename-safe characters.
function sanitizeFileName(name) {
  const base = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'attachment';
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 5,
  },
  fileFilter(_req, file, cb) {
    // Accept all files — fileParser decides what's usable
    cb(null, true);
  },
});

// The same bucket on every plan, pro included: the cost does not scale with plan.
const UPLOAD_LIMITS = Object.fromEntries(
  ['anon', 'free', 'starter', 'builder', 'pro'].map((tier) => [tier, { capacity: 30, refillPerSec: 30 / 60 }]),
);
router.post(['/api/media', '/media'], requireAuthOrSession, rateLimit({ family: 'uploads', limits: UPLOAD_LIMITS }), upload.single('file'), async (req, res) => {
  const userId = req.auth?.sub;
  if (!userId) return res.status(401).json({ error: 'Authentication required' });
  if (!req.file) return res.status(400).json({ error: 'No file provided' });

  try {
    const result = await publishMediaToCdn({
      userId,
      body: req.file.buffer,
      filename: sanitizeFileName(req.file.originalname),
      contentType: req.file.mimetype,
      category: req.body?.category || 'uploads',
    });
    res.json({ media: result });
  } catch (err) {
    log.warn('Media publish error', { userId, filename: req.file.originalname, error: err.message });
    const status = /configured/i.test(err.message) ? 503 : 422;
    res.status(status).json({ error: err.message });
  }
});

/**
 * POST /upload  (externally /api/upload — nginx strips /api before
 * forwarding to the backend, matching the convention used by every
 * other route module in this directory).
 *
 * Accepts: multipart/form-data with field "file" (single) or "files" (multi)
 * Returns: { attachments: [{ name, type, content|base64|mimeType, originalSize, ... }] }
 */
router.post('/upload', requireAuthOrSession, rateLimit({ family: 'uploads', limits: UPLOAD_LIMITS }), upload.array('files', 5), async (req, res) => {
  // Also support single-file field name "file"
  const files = req.files?.length ? req.files : (req.file ? [req.file] : []);

  if (!files.length) {
    return res.status(400).json({ error: 'No files provided' });
  }

  const results = [];
  const errors = [];

  for (const file of files) {
    const safeName = sanitizeFileName(file.originalname);
    try {
      const attachment = await parseFile(file.buffer, safeName, file.mimetype);
      results.push({
        name: safeName,
        size: file.size,
        ...attachment,
      });
    } catch (err) {
      log.warn('File parse error', { filename: safeName, error: err.message });
      errors.push({ name: safeName, error: err.message });
    }
  }

  if (results.length === 0 && errors.length > 0) {
    return res.status(422).json({ error: errors[0].error, errors });
  }

  res.json({ attachments: results, errors });
});

export default router;
