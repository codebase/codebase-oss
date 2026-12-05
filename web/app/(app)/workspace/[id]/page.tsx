'use client';

/**
 * Dynamic workspace route — /workspace/[id]
 *
 * The `id` URL param is a UUID identifying this workspace. There is one
 * workspace: desktop docks chat/tools beside the preview; compact screens
 * keep tools in the Advanced drawer. Handoff params
 * (`create`/`draft` from /create, `base`/`scaffold`/`prompt` from the Base
 * builder) are read by the page itself.
 *
 * The WorkspaceProvider sits above the page so the WebSocket, build state and
 * session identity belong to the route.
 */
import { Suspense, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { WorkspaceProvider } from '../contexts/WorkspaceContext';
import { notifications } from '@mantine/notifications';
import { describeDeployReturn, stripDeployReturn } from '../hooks/deployReturn';
import { withoutRetiredModeParams } from '../hooks/retiredModeParams';
import { useConvexAvailability } from '@/components/providers/ConvexClientProvider';
import { WorkspaceLocalDevFallback } from '../components/WorkspaceLocalDevFallback';
import '../components/workspace-desktop.css';

const WorkspacePage = dynamic(
  () => import('../components/WorkspacePage'),
  { ssr: false }
);

export default function Page() {
  return (
    <Suspense fallback={null}>
      <WorkspaceRouteEntry />
    </Suspense>
  );
}

function WorkspaceRouteEntry() {
  const { available, required } = useConvexAvailability();

  if (required && !available) {
    return <WorkspaceLocalDevFallback />;
  }

  return (
    <WorkspaceProvider>
      <WorkspaceRouter />
    </WorkspaceProvider>
  );
}

function WorkspaceRouter() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  // Acknowledge a Vercel/Netlify OAuth return once, then clean the URL.
  useEffect(() => {
    const notice = describeDeployReturn(searchParams);
    if (!notice) return;
    notifications.show({ ...notice, autoClose: 8000 });
    router.replace(`${pathname}${stripDeployReturn(searchParams)}`);
  }, [searchParams, router, pathname]);

  useEffect(() => {
    const qs = withoutRetiredModeParams(new URLSearchParams(searchParams.toString()));
    if (qs === null) return;
    router.replace(`${pathname}${qs}`);
  }, [searchParams, router, pathname]);

  return <WorkspacePage />;
}
