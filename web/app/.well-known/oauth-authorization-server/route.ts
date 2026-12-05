import { authorizationServerMetadata, metadataResponse } from '@/lib/mcpOauthMetadata';

// RFC 8414 Authorization Server Metadata for MCP connectors.
export function GET() {
  return metadataResponse(authorizationServerMetadata());
}
