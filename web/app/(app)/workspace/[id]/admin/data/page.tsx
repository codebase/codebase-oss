import type { Metadata } from 'next';
import TrailbaseDataExplorer from './TrailbaseDataExplorer';

export const metadata: Metadata = {
  title: 'TrailBase Data - Codebase',
  description: 'Inspect project-owned TrailBase records.',
};

export default async function WorkspaceTrailbaseDataPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <TrailbaseDataExplorer workspaceId={id} />;
}
