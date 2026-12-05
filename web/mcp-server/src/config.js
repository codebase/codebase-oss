const DEFAULT_BASE_URL = "http://127.0.0.1:3001";
const DEFAULT_HTTP_HOST = "127.0.0.1";
const DEFAULT_HTTP_PORT = 3002;

function normalizeBaseUrl(rawValue) {
  const candidate = rawValue && rawValue.trim() ? rawValue.trim() : DEFAULT_BASE_URL;
  const url = new URL(candidate);
  return url.toString().replace(/\/$/, "");
}

function normalizeTransport(rawValue) {
  const transport = rawValue?.trim().toLowerCase() || "stdio";
  if (transport !== "stdio" && transport !== "http") {
    throw new Error("CODEBASE_MCP_TRANSPORT must be either 'stdio' or 'http'");
  }
  return transport;
}

function normalizeHttpPort(rawValue) {
  if (rawValue === undefined || rawValue === "") return DEFAULT_HTTP_PORT;

  const port = Number(rawValue);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("CODEBASE_MCP_PORT must be an integer between 0 and 65535");
  }
  return port;
}

export function loadConfig(env = process.env) {
  return {
    baseUrl: normalizeBaseUrl(env.CODEBASE_BASE_URL),
    apiKey: env.CODEBASE_API_KEY?.trim() || null,
    accessToken: env.CODEBASE_ACCESS_TOKEN?.trim() || null,
    transport: normalizeTransport(env.CODEBASE_MCP_TRANSPORT),
    httpHost: env.CODEBASE_MCP_HOST?.trim() || DEFAULT_HTTP_HOST,
    httpPort: normalizeHttpPort(env.CODEBASE_MCP_PORT),
  };
}
