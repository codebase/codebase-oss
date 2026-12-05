import { Suspense } from 'react';
import { BuildSuccessDashboard } from '../components/BuildSuccessDashboard';

export const metadata = {
  title: 'Build Success — Admin',
};

export default function BuildSuccessPage() {
  return (
    <Suspense fallback={null}>
      <BuildSuccessDashboard />
    </Suspense>
  );
}
