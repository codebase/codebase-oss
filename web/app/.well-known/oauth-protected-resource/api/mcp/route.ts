import { metadataResponse, protectedResourceMetadata } from '@/lib/mcpOauthMetadata';

// RFC 9728 Protected Resource Metadata for https://codebase.design/api/mcp —
// the URL the endpoint's 401 challenge names in resource_metadata.
export function GET() {
  return metadataResponse(protectedResourceMetadata());
}
