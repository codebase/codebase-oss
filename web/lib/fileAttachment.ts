/**
 * Shared file attachment types and upload utility.
 * Used by the workspace prompt bar and the Create composer.
 */

export interface Attachment {
  name: string;
  type: 'text' | 'image' | 'document';
  content?: string;
  base64?: string;
  mimeType?: string;
  originalSize?: number;
}

export const UPLOAD_TIMEOUT_MS = 60_000;

/**
 * Upload files to /api/upload. Same-origin path: a Next.js rewrite in
 * next.config.ts forwards this to the backend's routes/uploads.js so
 * we don't have to deal with cross-origin cookies / CORS. The backend
 * lives on a different port and prod nginx doesn't currently proxy
 * /api/upload — the rewrite is what makes this resolve.
 */
export async function uploadFiles(
  files: File[],
  options: { timeoutMs?: number } = {},
): Promise<{ attachments: Attachment[]; errors: { name: string; error: string }[] }> {
  const formData = new FormData();
  for (const f of files) formData.append('files', f);

  const controller = new AbortController();
  const timeoutMs = Math.max(1, options.timeoutMs ?? UPLOAD_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch('/api/upload', {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Upload timed out after ${Math.max(1, Math.ceil(timeoutMs / 1000))} seconds`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error(err.error || `Upload failed: ${res.status}`);
  }
  return res.json();
}
