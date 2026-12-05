/**
 * Single-secret operations.
 *
 *   DELETE /api/projects/[id]/secrets/[name]   — remove one secret
 *
 * Sibling route to /api/projects/[id]/secrets which handles list + set.
 * Lives in its own segment so the URL stays self-documenting and we can
 * cleanly add GET (single secret detail) later if we ever want to show
 * audit history per-secret.
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { deleteSecret } from '@/lib/secrets/store';

type RouteContext = { params: Promise<{ id: string; name: string }> };

const KEY_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

export async function DELETE(_req: Request, ctx: RouteContext) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }

  const { id: projectId, name: keyName } = await ctx.params;
  if (!projectId) {
    return NextResponse.json({ error: 'bad_request', message: 'projectId required' }, { status: 400 });
  }
  if (!keyName || !KEY_NAME_RE.test(keyName)) {
    return NextResponse.json({ error: 'bad_request', message: 'invalid keyName' }, { status: 400 });
  }

  try {
    await deleteSecret({ projectId, userId: session.user.id, keyName });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'internal_error';
    return NextResponse.json({ error: 'internal_error', message }, { status: 500 });
  }
}
