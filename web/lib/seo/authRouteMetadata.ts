import type { Metadata } from 'next';
import { buildMetadata } from './metadata';

interface AuthRouteMetadataInput {
  title: string;
  description: string;
  pathname: string;
}

export function buildAuthRouteMetadata(input: AuthRouteMetadataInput): Metadata {
  return buildMetadata({
    ...input,
    category: 'private',
    robots: false,
    suppressTwitter: true,
  });
}
