import { ApiError } from "./client.js";

export function jsonToolResult(payload) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function errorToolResult(error) {
  if (error instanceof ApiError) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `${error.method} ${error.path} failed (${error.status}): ${error.message}`,
        },
      ],
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: message,
      },
    ],
  };
}

export function wrapTool(handler) {
  return async (args, extra) => {
    try {
      return jsonToolResult(await handler(args, extra));
    } catch (error) {
      return errorToolResult(error);
    }
  };
}

function formatExpiry(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return new Date(value).toISOString();
}

/**
 * Plain-language note an agent can relay to its human: where to see the
 * app, where to open it in Codebase, where the source is, and why a build
 * did not succeed. Null when the payload carries none of those fields.
 */
export function handoffNote(payload) {
  if (!payload || typeof payload !== "object") return null;
  const lines = [];
  if (typeof payload.summary === "string" && payload.summary) {
    lines.push(`Built: ${payload.summary}`);
  }
  if (typeof payload.previewUrl === "string" && payload.previewUrl) {
    const expiry = formatExpiry(payload.previewExpiresAt);
    const browserNote = "a browser link; a script must keep cookies across the redirect";
    lines.push(`Preview: ${payload.previewUrl} (${browserNote}${expiry ? `; open before it expires ${expiry}, fetch status again for a fresh link` : ""})`);
  }
  if (typeof payload.workspaceUrl === "string" && payload.workspaceUrl) {
    lines.push(`Open in Codebase: ${payload.workspaceUrl}`);
  }
  if (typeof payload.sourceUrl === "string" && payload.sourceUrl) {
    lines.push(`Source zip: ${payload.sourceUrl} (download with this API key)`);
  }
  const failure = payload.failure;
  if (failure && typeof failure === "object" && failure.message) {
    const advice = failure.retryable
      ? "Retrying may work."
      : "Retrying will not help; this needs the account owner.";
    lines.push(`Build did not succeed (${failure.code}): ${failure.message} ${advice}`);
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/** Like wrapTool, plus a second text block with the handoff note. */
export function wrapHandoffTool(handler) {
  return async (args, extra) => {
    try {
      const payload = await handler(args, extra);
      const result = jsonToolResult(payload);
      const note = handoffNote(payload);
      if (note) result.content.push({ type: "text", text: note });
      return result;
    } catch (error) {
      return errorToolResult(error);
    }
  };
}
