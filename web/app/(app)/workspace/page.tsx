import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { withNewWorkspaceMarker } from './hooks/freshWorkspaceRoute';

type SearchParams = Record<string, string | string[] | undefined>;

type WorkspacePageProps = {
  searchParams?: Promise<SearchParams>;
};

function buildQueryString(searchParams: SearchParams) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === 'string') {
      params.append(key, value);
    } else if (Array.isArray(value)) {
      value.forEach((item) => params.append(key, item));
    }
  }

  return withNewWorkspaceMarker(params.toString());
}

/**
 * Bare /workspace route: redirect on the server so workspace creation does
 * not depend on client hydration. The `new=1` marker tells the client there
 * is no project session to look up yet.
 */
export default async function Page({ searchParams = Promise.resolve({}) }: WorkspacePageProps) {
  const resolvedSearchParams = await searchParams;
  redirect(`/workspace/${randomUUID()}${buildQueryString(resolvedSearchParams)}`);
}
