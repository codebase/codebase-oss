import { metadataResponse, protectedResourceMetadata } from '@/lib/mcpOauthMetadata';

// RFC 9728 Protected Resource Metadata for the hosted MCP endpoint (root form).
export function GET() {
  return metadataResponse(protectedResourceMetadata());
}
