/**
 * S3 Object Storage client — backed by Garage.
 *
 * Stores generated project files in S3-compatible storage.
 * Falls back to local disk if S3 is not configured.
 *
 * Bucket: generated-projects
 * Key format: {userId}/{projectDirName}/{filePath}
 */
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { createLogger } from './logger.js';
import { env } from './env.js';

const log = createLogger('Storage');

const S3_ENDPOINT = env.S3_ENDPOINT;
const S3_ACCESS_KEY = env.S3_ACCESS_KEY;
const S3_SECRET_KEY = env.S3_SECRET_KEY;
const S3_BUCKET = env.S3_BUCKET || 'generated-projects';
const S3_REGION = env.S3_REGION || 'us-east-1';

let client = null;

function hasStorageConfig() {
  return !!(S3_ENDPOINT && S3_ACCESS_KEY && S3_SECRET_KEY);
}

function getClient() {
  if (client) return client;
  if (!hasStorageConfig()) {
    throw new Error('S3 storage is not configured');
  }

  client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    credentials: {
      accessKeyId: S3_ACCESS_KEY,
      secretAccessKey: S3_SECRET_KEY,
    },
    forcePathStyle: true, // Required for Garage/Minio
  });

  log.info('S3 client initialized', { endpoint: S3_ENDPOINT, bucket: S3_BUCKET });
  return client;
}

/**
 * Upload a file to S3.
 * @param {string} key - S3 object key (e.g. 'user123/my-app-2026/index.html')
 * @param {Buffer|string} body - File content
 * @param {string} [contentType] - MIME type
 */
export async function putObject(key, body, contentType = 'application/octet-stream') {
  const s3 = getClient();
  await s3.send(new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
  }));
  log.debug('Uploaded', { key, size: body.length });
}

/**
 * Download a file from S3.
 * @param {string} key - S3 object key
 * @returns {Promise<Buffer>}
 */
export async function getObject(key) {
  const s3 = getClient();
  const resp = await s3.send(new GetObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
  }));
  const chunks = [];
  for await (const chunk of resp.Body) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * List objects under a prefix.
 * @param {string} prefix - Key prefix (e.g. 'user123/my-app-2026/')
 * @returns {Promise<string[]>} Array of keys
 */
export async function listObjects(prefix) {
  const s3 = getClient();
  const keys = [];
  let continuationToken;

  do {
    const resp = await s3.send(new ListObjectsV2Command({
      Bucket: S3_BUCKET,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));
    for (const obj of (resp.Contents || [])) {
      keys.push(obj.Key);
    }
    continuationToken = resp.NextContinuationToken;
  } while (continuationToken);

  return keys;
}

/**
 * Delete all objects under a prefix (for project deletion).
 * @param {string} prefix - Key prefix
 */
export async function deletePrefix(prefix) {
  const keys = await listObjects(prefix);
  if (keys.length === 0) return;

  const s3 = getClient();
  // S3 delete supports max 1000 keys per request
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    await s3.send(new DeleteObjectsCommand({
      Bucket: S3_BUCKET,
      Delete: { Objects: batch.map(k => ({ Key: k })) },
    }));
  }
  log.info('Deleted prefix', { prefix, count: keys.length });
}

/**
 * Check if S3 storage is available.
 */
export async function isStorageAvailable() {
  if (!hasStorageConfig()) {
    log.info('S3 storage disabled — missing S3_ENDPOINT/S3_ACCESS_KEY/S3_SECRET_KEY');
    return false;
  }

  try {
    const s3 = getClient();
    await s3.send(new ListObjectsV2Command({
      Bucket: S3_BUCKET,
      MaxKeys: 1,
    }));
    return true;
  } catch (err) {
    log.warn('S3 storage not available', { error: err.message });
    return false;
  }
}
