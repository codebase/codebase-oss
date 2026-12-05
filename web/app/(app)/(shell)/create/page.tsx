import { redirect } from 'next/navigation';

type SearchParams = Record<string, string | string[] | undefined>;

/** Old bookmarks and handoffs use the same workspace as Build. */
export default async function CreatePage({ searchParams = Promise.resolve({}) }: { searchParams?: Promise<SearchParams> }) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach(item => params.append(name, item));
    else if (typeof value === 'string') params.set(name, value);
  }
  const query = params.toString();
  redirect(`/workspace${query ? `?${query}` : ''}`);
}
