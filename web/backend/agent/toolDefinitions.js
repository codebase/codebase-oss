/**
 * Tool Definitions for Chat Completions
 *
 * JSON Schema definitions for each tool the agent can call.
 * These are sent in the `tools` array of the Chat Completions request.
 *
 * IMPROVEMENT over Codex: Codex defines tools in Rust structs with
 * Responses API format. These are standard OpenAI function calling schemas
 * that work with every Chat Completions provider.
 *
 * IMPROVEMENT: Detailed descriptions with examples. Codex's tool descriptions
 * are minimal — we give the model enough context to use tools correctly on
 * the first try, reducing unnecessary tool call rounds.
 */
import { flag } from '../lib/env.js';
import { isBackendKnownUnavailable } from '../lib/backendCapability.js';

/**
 * All tool definitions for the agentic loop.
 * @type {Array<{type: string, function: object}>}
 */
export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'shell',
      description: [
        'Execute a shell command in the project directory.',
        'Use for: running tests (npm test), the scaffold check (npm run codebase:check), installing packages (npm install X),',
        'git commands, file system operations (mkdir, cp, mv), and any terminal task.',
        'Commands run in a bash shell. The full stdout + stderr is returned.',
        'If the command fails, you will see the exit code and error output — analyze it and try a different approach.',
        'Long-running commands are killed after the timeout.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The shell command to execute. Use && to chain commands.',
          },
          workdir: {
            type: 'string',
            description: 'Working directory relative to project root. Defaults to project root if omitted.',
          },
          timeout_ms: {
            type: 'number',
            description: 'Timeout in milliseconds. Default: 120000 (2 minutes). Max: 300000 (5 minutes).',
          },
        },
        required: ['command'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'read_file',
      description: [
        'Read the contents of a file. Returns the content with line numbers.',
        'Always read a file before editing it to understand its current state.',
        'For large files, use offset and limit to read specific sections.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'File path relative to project root.',
          },
          offset: {
            type: 'number',
            description: 'Starting line number (1-based). Omit to start from the beginning.',
          },
          limit: {
            type: 'number',
            description: 'Maximum number of lines to read. Omit to read the entire file.',
          },
        },
        required: ['path'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'write_file',
      description: [
        'Create a new file or completely overwrite an existing file.',
        'Use this for creating new files. For modifying existing files, prefer edit_file instead.',
        'Parent directories are created automatically.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'File path relative to project root.',
          },
          content: {
            type: 'string',
            description: 'The complete file content to write.',
          },
        },
        required: ['path', 'content'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: [
        'Make a targeted edit to an existing file by finding and replacing specific text.',
        'More surgical than write_file — only changes the matched section.',
        'The old_text must match EXACTLY (including whitespace and indentation).',
        'If old_text appears multiple times, the edit will fail — provide more surrounding context to make it unique.',
        'Always read_file first to see the exact content before editing.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'File path relative to project root.',
          },
          old_text: {
            type: 'string',
            description: 'The exact text to find and replace. Must be unique in the file.',
          },
          new_text: {
            type: 'string',
            description: 'The replacement text.',
          },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'list_files',
      description: [
        'List files and directories. Without a pattern, lists the immediate contents of the directory.',
        'With a glob pattern, recursively matches files (e.g. "**/*.tsx" finds all TSX files).',
        'Use this to explore project structure before reading or editing files.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Directory path relative to project root. Defaults to "." (project root).',
          },
          pattern: {
            type: 'string',
            description: 'Glob pattern to filter results (e.g. "**/*.js", "src/**/*.tsx", "*.json").',
          },
        },
        required: [],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'multi_edit',
      description: [
        'Apply multiple edits across one or more files in a single operation.',
        'Each edit finds exact text (old_text) and replaces it with new_text — same semantics as edit_file.',
        'Use this instead of edit_file when you need to make 2 or more related changes.',
        'Edits to the same file are applied sequentially (each sees the result of the previous one).',
        'Per-file atomicity: if any edit to a file fails, that file is rolled back. Other files are unaffected.',
        'Set replace_all to true on an edit to replace ALL occurrences of old_text in that file.',
        'Always read_file first to see the exact content before editing.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            description: 'Array of edits to apply.',
            items: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description: 'File path relative to project root.',
                },
                old_text: {
                  type: 'string',
                  description: 'The exact text to find. Must be unique in the file (unless replace_all is true).',
                },
                new_text: {
                  type: 'string',
                  description: 'The replacement text.',
                },
                replace_all: {
                  type: 'boolean',
                  description: 'If true, replace ALL occurrences of old_text in the file. Default: false.',
                },
              },
              required: ['path', 'old_text', 'new_text'],
            },
          },
        },
        required: ['edits'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'search_files',
      description: [
        'Search file contents using a regex pattern (powered by ripgrep).',
        'Returns matching lines with file paths and line numbers.',
        'Use to find function definitions, imports, usages, error messages, etc.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          pattern: {
            type: 'string',
            description: 'Regex pattern to search for (e.g. "function handleSubmit", "import.*React", "TODO").',
          },
          path: {
            type: 'string',
            description: 'Directory to search in, relative to project root. Defaults to "." (entire project).',
          },
          include: {
            type: 'string',
            description: 'Glob to filter which files to search (e.g. "*.ts", "*.{js,jsx}").',
          },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: [
        'Search the web for current information using Tavily.',
        'Use when you need to look up documentation, find API references, check library usage,',
        'or research how to implement something you are not sure about.',
        'Returns a concise answer plus relevant page excerpts with URLs.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'The search query. Be specific — e.g. "Mantine v7 Select component onChange handler" not just "Mantine select".',
          },
          max_results: {
            type: 'number',
            description: 'Number of results to return (1-10). Default: 5.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description: [
        'Generate an image from a text prompt using AI and save it to the project.',
        'On a first build, generate the hero image and at most one more key image with this tool; every other image slot uses placeholder markup (data-codebase-placeholder-* attributes on an <img> whose src is the project placeholder file).',
        'On follow-ups, call it only when the user asks for an image. If it returns an error, use placeholder markup for that slot instead.',
        'The image is generated asynchronously (5-15 seconds) and saved to the specified path.',
        'Returns the local file path, dimensions, and file size.',
        'Write a specific prompt: describe the physical subject, style, lighting, composition, and colors.',
        'Describe the real place, object, or person as a photograph, never the website: no site, app, page, booking form, UI, or screens in the prompt.',
        'Choose dimensions that match the layout: 1344x768 for wide banners, 1024x1024 for square cards, 1216x832 for hero images.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: [
              'Detailed description of the image to generate.',
              'Be specific about: subject, style (photorealistic, illustration, flat design),',
              'lighting (studio, natural, dramatic), composition (centered, rule of thirds),',
              'colors (warm tones, blue accent, muted pastels), and mood (professional, playful, elegant).',
              'Describe the physical subject, never the website it appears on.',
              'Example: "Sunlit bicycle repair workshop, tools on a pegboard, wooden workbench, natural light, shallow depth of field, photorealistic"',
            ].join(' '),
          },
          path: {
            type: 'string',
            description: [
              'Where to save the image relative to project root.',
              'Use the project convention:',
              '  "public/images/hero.webp" — Next, React/Vite (served at /images/hero.webp)',
              '  "assets/hero.webp" — plain HTML projects (served at assets/hero.webp)',
              'Always use .webp extension for best compression.',
            ].join(' '),
          },
          width: {
            type: 'number',
            description: 'Image width in pixels. Must pair with height: 1024x1024 (square), 1216x832 (3:2 hero), 1152x896 (4:3 card), 1344x768 (16:9 banner), 832x1216 (portrait), 1536x640 (ultra-wide). Default: 1024.',
          },
          height: {
            type: 'number',
            description: 'Image height in pixels. Must pair with width (see width description for valid pairs). Default: 1024.',
          },
        },
        required: ['prompt', 'path'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'web_read',
      description: [
        'Fetch a web page and return its content as clean markdown.',
        'Use when you need to read documentation, API references, tutorials, or any web page.',
        'Pair with web_search: search finds URLs, web_read extracts the content.',
        'Returns the page converted to markdown, truncated to 50K characters.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'The full URL to fetch (must start with http:// or https://).',
          },
        },
        required: ['url'],
      },
    },
  },

  {
    type: 'function',
    function: {
      name: 'execute',
      description: [
        'Run JavaScript code in a secure, isolated sandbox.',
        'The sandbox has NO access to the filesystem, network, environment variables, or child processes.',
        'Use for: computing values, data transformations, algorithms, math, JSON manipulation,',
        'string processing, and any pure computation that does not need external resources.',
        'Assign the result to module.exports to return data to the conversation.',
        'The sandbox has a 64MB memory limit and 5-second CPU time limit.',
        'Do NOT use this for code that needs npm packages, file I/O, or network access — use shell instead.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: 'JavaScript code to execute. Assign result to module.exports. Example: module.exports = [1,2,3].map(x => x * 2);',
          },
        },
        required: ['code'],
      },
    },
  },

  // ── Build pane v3: task list tools ──
  // Drive the live checklist the user sees while a build runs. Backed by
  // agent/taskStore.js; no-op when the agent is invoked without a UI
  // session bound (subagents, repair loop) so call sites stay safe.
  {
    type: 'function',
    function: {
      name: 'task_create',
      description: [
        'Add a task to the build\'s task list — visible to the user as a checklist on the build pane.',
        'Use this at the START of a build to declare 3-5 tasks that capture the work you\'re about to do, then transition them with task_update as you work.',
        'The user sees the active task in a card with a spinner; the activeForm string is what scrolls in the spinner. Make it concrete and present-continuous.',
        'Only create tasks for meaningful units of work (e.g. "Implement the chat input"), not for every file read.',
        'If a plan.md exists in the project root, your tasks should map roughly to its top-level steps.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          subject: {
            type: 'string',
            description: 'Short imperative title shown in the task list. ≤80 characters. Example: "Implement the theme toggle".',
          },
          description: {
            type: 'string',
            description: 'One- to two-sentence summary of what this task entails. ≤300 characters.',
          },
          activeForm: {
            type: 'string',
            description: 'Present-continuous label shown in the spinner when this task is in_progress. ≤60 characters. Example: "Implementing the theme toggle". If omitted, the subject is used.',
          },
        },
        required: ['subject', 'description'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'task_update',
      description: [
        'Update a task on the build\'s task list — change its status (pending → in_progress → completed) or refine its label.',
        'Mark a task in_progress BEFORE you begin work on it, and completed AS SOON AS it\'s finished. The user watches the panel update live.',
        'Set status to "deleted" to remove a task that\'s no longer relevant.',
        'You can also update subject / description / activeForm if you learn something that changes the task framing.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'The id returned when the task was created (or shown by task_list).',
          },
          status: {
            type: 'string',
            enum: ['pending', 'in_progress', 'completed', 'deleted'],
            description: 'New status. Mark in_progress when you start, completed when done, deleted to remove.',
          },
          subject: {
            type: 'string',
            description: 'New title (≤80 chars). Optional — only set if you want to change it.',
          },
          description: {
            type: 'string',
            description: 'New description (≤300 chars). Optional.',
          },
          activeForm: {
            type: 'string',
            description: 'New present-continuous spinner label (≤60 chars). Optional.',
          },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'task_list',
      description: 'List the current build task list. Useful when the model has lost track and wants to re-orient. The user sees the same list live in the build pane.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_plan',
      description: [
        'Share a short implementation plan with the user before you start writing code.',
        'Call this ONCE, early, only for non-trivial builds — a multi-screen app, real data/backend, several features, or anything where the approach is worth aligning on. Skip it for a one-screen tweak or an obvious small change; just build those.',
        'The plan appears in the user\'s Plan tab and is saved to plan.md. It does not pause the build — proceed with implementation after proposing it; the user may revise or comment, which arrives as follow-up guidance.',
        'Write 3-7 concise markdown bullets/steps describing WHAT you will build and the key choices (data model, screens, libraries) — not a file-by-file inventory. Your task_create tasks should map to these steps.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short title for the plan, e.g. "Recipe app — plan". ≤80 characters.',
          },
          plan: {
            type: 'string',
            description: 'The plan as markdown (3-7 steps/bullets). Describe the approach and key decisions, not every file.',
          },
        },
        required: ['plan'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description: [
        'Ask the user ONE clarifying question mid-build and wait for their answer before continuing.',
        'Use this ONLY for a genuine fork where guessing wrong would waste the build — auth method (email vs OAuth), paid vs free, which data model, brand direction. Do NOT use it for things you can infer, decide reasonably yourself, or look up. Most builds should never call it.',
        'Phrase the choice as 2-4 short options; the user is always also offered a free-text "Other", so you do not need an exhaustive list. The build pauses until they respond; if they do not answer in a few minutes it resumes with a best-effort assumption, so keep going productively on unrelated work when you can rather than blocking early.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: 'The single, specific question to ask. ≤140 characters.',
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: '2-4 short answer choices (a few words each). The user also gets a free-text "Other".',
          },
        },
        required: ['question', 'options'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description: [
        'Remember something durable across future sessions. Use this when you learn something worth keeping — but only what is genuinely useful later and NOT derivable from the code itself.',
        'GOOD to save: a user preference ("prefers dark, minimal UIs", "always wants Inter font", "hates modals"), a correction the user made and why, or a non-obvious project gotcha/decision ("the API rate-limits at 10/s", "auth uses cookie X not header Y").',
        'Do NOT save: what the code already shows (file structure, tech stack, which library is used), one-off task details, or obvious facts.',
        'scope "user" = a preference that should follow this user across ALL their projects (most preferences). scope "project" = a fact specific to this one project.',
        'Update, don\'t duplicate: reuse the same short description to refine an existing memory rather than creating near-duplicates.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['user', 'project'],
            description: 'user = follows the user everywhere (preferences); project = specific to this project.',
          },
          type: {
            type: 'string',
            enum: ['preference', 'feedback', 'gotcha'],
            description: 'preference = how the user likes things; feedback = a correction + why; gotcha = a non-obvious fact/constraint.',
          },
          description: {
            type: 'string',
            description: 'Short stable label (≤60 chars) — reuse the same one to update an existing memory. e.g. "ui-style-preference".',
          },
          body: {
            type: 'string',
            description: 'The memory itself, 1-3 sentences. For feedback, include the why and how to apply it.',
          },
        },
        required: ['scope', 'description', 'body'],
      },
    },
  },
];

/**
 * Backend tools — provision a TrailBase backend, declare tables, seed data,
 * and query rows. They are advertised only when the operator explicitly
 * enables the feature and configures the control-plane secret.
 */
export const BACKEND_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'backend_provision',
      description: [
        'Provision or reuse a backend database for this app. Returns the public base URL the generated frontend should fetch from.',
        'Call this once at the start of any build that needs persisted data such as todos, posts, comments, profiles, dashboards, or saved settings.',
        'Skip for static or marketing pages with no persisted data.',
        'Idempotent: calling twice returns the same backend for the current app.',
      ].join(' '),
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'backend_create_table',
      description: [
        'Create a database table and expose it as a REST endpoint at /api/records/v1/{name}.',
        'The platform automatically adds id (UUID primary key) and created (Unix timestamp). Do not include those in columns.',
        'Declare only app data columns. Types are text, integer, real, or blob. Use integer for booleans.',
        'Pick read/write access as public or auth. Default to public/public for solo demo apps unless the user clearly asked for private or authenticated data.',
        'Returns the REST endpoint and an example fetch the frontend can copy.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Identifier-safe table name, e.g. "todos", "posts", "comments". Also used as the REST path segment.',
          },
          columns: {
            type: 'array',
            description: 'Data columns only. Do not include id or created.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Identifier-safe column name.' },
                type: {
                  type: 'string',
                  enum: ['text', 'integer', 'real', 'blob'],
                  description: 'SQLite STRICT type. Use text for strings, integer for whole numbers/booleans, real for decimals, blob for binary.',
                },
                required: { type: 'boolean', description: 'If true, NULL is rejected. Default false.' },
              },
              required: ['name', 'type'],
            },
          },
          read: {
            type: 'string',
            enum: ['public', 'auth'],
            description: 'Who can read rows. "public" means anyone; "auth" means signed-in users. Defaults to "public".',
          },
          write: {
            type: 'string',
            enum: ['public', 'auth'],
            description: 'Who can create, update, or delete rows. "public" means anyone; "auth" means signed-in users. Defaults to "public".',
          },
        },
        required: ['name', 'columns'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'backend_seed',
      description: [
        'Insert sample rows into a table created with backend_create_table.',
        'Use this for initial demo data so the app renders useful content on first load.',
        'Rows use app data columns only; id and created are auto-populated.',
        'Limit: 100 rows per call. Partial row errors are reported individually.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          table: { type: 'string', description: 'Name of the table to insert into.' },
          rows: {
            type: 'array',
            description: 'Rows to insert. Each row is an object whose keys match data column names.',
            items: { type: 'object' },
          },
        },
        required: ['table', 'rows'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'backend_query',
      description: [
        'Read rows from a backend table. Use to inspect seed data or debug frontend integration.',
        'Returns up to limit rows, default 50 and max 200.',
        'filter is an object of equality matches such as {done: 1, status: "active"}.',
        'order is a column name; prefix with "-" for descending, e.g. "-created".',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          table: { type: 'string', description: 'Table to read from.' },
          filter: {
            type: 'object',
            description: 'Optional equality filter.',
            additionalProperties: true,
          },
          limit: { type: 'number', description: 'Max rows to return. 1-200. Default 50.' },
          order: { type: 'string', description: 'Sort column. Prefix with "-" for descending.' },
        },
        required: ['table'],
      },
    },
  },
];

/**
 * Backend tools offered to the model. Empty when the feature is off, the
 * control plane is unconfigured, the cached capability probe found the app
 * backend unusable, or this session already hit a platform failure.
 */
export function getBackendToolDefinitions({ session } = {}) {
  if (!flag('FEATURE_AI_BACKEND_TOOLS', false)) return [];
  if (!process.env.CONTROL_PLANE_SECRET) return [];
  if (session?.backendUnavailable === true) return [];
  if (isBackendKnownUnavailable()) return [];
  return BACKEND_TOOL_DEFINITIONS;
}

export function isBackendToolName(name) {
  return typeof name === 'string' && name.startsWith('backend_');
}

/** Drop backend_* tools from a turn's tool list (backend latched unavailable). */
export function withoutBackendTools(tools = []) {
  return tools.filter((tool) => !isBackendToolName(tool?.function?.name ?? tool?.name));
}

/**
 * Tool names that are safe to run in parallel (read-only, no side effects).
 *
 * IMPROVEMENT over Codex: Codex marks parallel-safety per tool in the Rust
 * registry. We do the same but make it a simple set that's easy to extend.
 *
 * dispatch_agent is parallel-safe because subagents are read-only and
 * operate in isolated context windows.
 *
 * execute is parallel-safe because it runs in a V8 isolate — fully
 * sandboxed with no side effects on the host.
 */
export const PARALLEL_SAFE_TOOLS = new Set([
  'read_file',
  'list_files',
  'search_files',
  'web_search',
  'web_read',
  'dispatch_agent',
  'execute',
  'task_list',
  'backend_query',
]);
