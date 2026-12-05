// @ts-check
/**
 * react-local-imports — every relative or `@/` import in src/ resolves to a
 * project file (with the extensions Vite resolves, or an index file). Parsed
 * with the project's TypeScript compiler so JSX and type-only imports are
 * read correctly; when node_modules is not installed yet the rule warns and
 * skips instead of failing the environment.
 *
 * The `missing-local-import` code and its message are matched by the
 * engine's repair guidance — keep them byte-identical.
 */
import path from 'node:path';

const LOCAL_IMPORT_EXTENSIONS = [
  '', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json',
  '.css', '.scss', '.sass', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp',
];

/** @param {string} importer @param {string} specifier */
function localImportPath(importer, specifier) {
  const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
  if (cleanSpecifier.startsWith('@/')) return path.join('src', cleanSpecifier.slice(2));
  if (cleanSpecifier.startsWith('./') || cleanSpecifier.startsWith('../')) {
    return path.join(path.dirname(importer), cleanSpecifier);
  }
  return null;
}

/** @param {import('../lib.mjs').CheckContext} ctx @param {string} importer @param {string} specifier */
function localImportExists(ctx, importer, specifier) {
  const candidate = localImportPath(importer, specifier);
  if (!candidate) return true;
  return LOCAL_IMPORT_EXTENSIONS.some((extension) => ctx.exists(`${candidate}${extension}`))
    || LOCAL_IMPORT_EXTENSIONS.slice(1).some((extension) => ctx.exists(path.join(candidate, `index${extension}`)));
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default async function reactLocalImports(ctx) {
  let ts;
  try {
    ts = await import('typescript');
  } catch {
    // Missing dev tooling is not a project defect — a pristine scaffold has
    // no node_modules yet. Skip the import validation with a warning instead
    // of failing the check on the environment.
    ctx.warn(
      'missing-typescript-parser',
      'TypeScript is unavailable (run npm install), so local source imports were not validated.',
      'node_modules/typescript',
    );
    return;
  }
  const sourceFiles = ctx.walk('src').filter((file) => /\.(?:[cm]?[jt]sx?)$/.test(file));
  for (const file of sourceFiles) {
    const sourceFile = ts.createSourceFile(file, ctx.read(file), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      let moduleNode = null;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        moduleNode = node.moduleSpecifier;
      } else if (
        ts.isCallExpression(node)
        && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length === 1
      ) {
        moduleNode = node.arguments[0];
      }
      if (moduleNode && ts.isStringLiteralLike(moduleNode)) {
        const specifier = moduleNode.text;
        if (!localImportExists(ctx, file, specifier)) {
          ctx.error(
            'missing-local-import',
            `Local import "${specifier}" does not resolve to a project file. Create the imported module or remove the stale import.`,
            file,
            'Fix every missing local import reported in this single check before validation reruns.',
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
}
