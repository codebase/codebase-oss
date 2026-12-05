import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Create | Codebase',
  description: 'Turn an idea into a visual draft, then build it for real with Codebase.',
};

export default function CreateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
