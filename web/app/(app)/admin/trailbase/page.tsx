import { Suspense } from 'react';
import { AdminTrailBase } from '../components/AdminTrailBase';

export const metadata = {
  title: 'TrailBase Admin - Admin',
};

export default function TrailBaseAdminPage() {
  return (
    <Suspense fallback={null}>
      <AdminTrailBase />
    </Suspense>
  );
}
