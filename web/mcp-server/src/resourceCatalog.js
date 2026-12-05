function encodeFilePath(filePath) {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function jsonResource(uri, value) {
  return {
    contents: [{
      uri: uri.toString(),
      mimeType: "application/json",
      text: JSON.stringify(value, null, 2),
    }],
  };
}

/** Resource templates, built with the caller's SDK ResourceTemplate (see tools/catalog.js). */
export function defineResourceDefinitions(apiClient, { ResourceTemplate }) {
  return [
    {
      name: "codebase_project_file",
      template: new ResourceTemplate("codebase://projects/{id}/files/{+path}", {
        list: undefined,
      }),
      config: {
        description: "Read a UTF-8 text file from a Codebase project.",
        mimeType: "text/plain",
      },
      handler: async (uri, { id, path }) => {
        const content = await apiClient.get(
          `/api/v1/projects/${encodeURIComponent(id)}/files/${encodeFilePath(path)}`,
        );
        return {
          contents: [{
            uri: uri.toString(),
            mimeType: "text/plain",
            text: content,
          }],
        };
      },
    },
    {
      name: "codebase_project_tree",
      template: new ResourceTemplate("codebase://projects/{id}/tree", {
        list: undefined,
      }),
      config: {
        description: "List the root files and directories in a Codebase project.",
        mimeType: "application/json",
      },
      handler: async (uri, { id }) => jsonResource(
        uri,
        await apiClient.get(`/api/v1/projects/${encodeURIComponent(id)}/files`),
      ),
    },
    {
      name: "codebase_gallery_snapshot",
      template: new ResourceTemplate("codebase://gallery/{id}/snapshot", {
        list: undefined,
      }),
      config: {
        description: "Read metadata for a published Codebase gallery project.",
        mimeType: "application/json",
      },
      handler: async (uri, { id }) => jsonResource(
        uri,
        await apiClient.get(`/api/v1/gallery/${encodeURIComponent(id)}`),
      ),
    },
  ];
}
