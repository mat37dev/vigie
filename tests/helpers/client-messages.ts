import path from "node:path";
import ts from "typescript";

/**
 * Checks, from the source files alone, that each component running in the browser finds its translations there: the
 * layouts only send the namespaces listed on their `ClientMessages`, and a component that reads another one shows
 * its raw key. The imports are followed from each file Next.js renders, through any number of files.
 */

/** Source files by path from the root of the project, with forward slashes: `src/app/[locale]/page.tsx`. */
export type SourceFiles = Record<string, string>;

const APP = "src/app";
/** The only file allowed to use the provider of next-intl, which this check cannot read. */
export const PROVIDER_FILE = "src/components/client-messages.tsx";
const PROVIDER = "ClientMessages";
const LIBRARIES = new Set(["next-intl", "use-intl", "use-intl/react"]);
const RAW_PROVIDERS = new Set(["NextIntlClientProvider", "IntlProvider"]);
/** They read the whole catalogue, or a namespace that has no name in the code. */
const UNREADABLE_HOOKS = new Set(["useMessages", "useExtracted"]);
/** The files of a route segment that Next.js renders. */
const RENDERED = /^(page|layout|template|error|global-error|loading|not-found|default|forbidden|unauthorized)\.(tsx?|jsx?)$/;
const LAYOUT = /^layout\./;
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"];

type Side = "server" | "browser";

type Module = {
  side: Side | null;
  /** What it imports, or re-exports, for more than its types, as written there. */
  imports: string[];
  namespaces: string[];
  /** What makes the file impossible to check when it runs in the browser. */
  unreadable: string[];
  /** What is refused wherever the file runs. */
  refused: string[];
  source: ts.SourceFile;
};

function resolveImport(files: SourceFiles, from: string, specifier: string): string | null {
  const isLocal = specifier.startsWith(".") || specifier.startsWith("@/");
  if (!isLocal) {
    return null;
  }
  const base = specifier.startsWith("@/")
    ? `src/${specifier.slice(2)}`
    : path.posix.join(path.posix.dirname(from), specifier);
  const found = EXTENSIONS.map((extension) => base + extension).find((candidate) => candidate in files);
  if (!found && !/\.(css|json|svg|png)$/.test(specifier)) {
    throw new Error(`${from}: cannot find the file of the import "${specifier}"`);
  }
  return found ?? null;
}

function directiveOf(source: ts.SourceFile): Side | null {
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) {
      return null;
    }
    if (statement.expression.text === "use client") {
      return "browser";
    }
    if (statement.expression.text === "use server") {
      return "server";
    }
  }
  return null;
}

function readModule(file: string, text: string): Module {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const result: Module = {
    side: directiveOf(source),
    imports: [],
    namespaces: [],
    unreadable: [],
    refused: [],
    source,
  };
  /** Local names of what the file takes from next-intl. */
  const hooks = new Map<string, string>();

  const takeFromLibrary = (name: string, local: string | null) => {
    if (RAW_PROVIDERS.has(name) && file !== PROVIDER_FILE) {
      result.refused.push(`uses ${name}: use ${PROVIDER} (${PROVIDER_FILE}) in a layout instead`);
    }
    if (UNREADABLE_HOOKS.has(name)) {
      result.unreadable.push(`uses ${name}`);
    }
    if (name === "useTranslations") {
      if (local) {
        hooks.set(local, name);
      } else {
        result.refused.push("exports useTranslations again: import it from next-intl where it is used");
      }
    }
  };

  const visitImport = (node: ts.ImportDeclaration) => {
    const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
    const clause = node.importClause;
    const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
    const onlyTypes =
      clause?.isTypeOnly || (named && named.length > 0 && !clause?.name && named.every((element) => element.isTypeOnly));
    if (onlyTypes) {
      return;
    }
    if (!LIBRARIES.has(specifier)) {
      result.imports.push(specifier);
      return;
    }
    if (!named) {
      result.refused.push(`imports the whole of ${specifier}: import the names it uses`);
    }
    for (const element of named ?? []) {
      takeFromLibrary((element.propertyName ?? element.name).text, element.name.text);
    }
  };

  const visitExport = (node: ts.ExportDeclaration) => {
    if (node.isTypeOnly || !node.moduleSpecifier) {
      return;
    }
    const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
    if (!LIBRARIES.has(specifier)) {
      result.imports.push(specifier);
    } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      node.exportClause.elements.forEach((element) => takeFromLibrary((element.propertyName ?? element.name).text, null));
    } else {
      result.refused.push(`exports the whole of ${specifier} again`);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      visitImport(node);
      return;
    }
    if (ts.isExportDeclaration(node)) {
      visitExport(node);
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier)) {
        result.imports.push(specifier.text);
      } else {
        result.unreadable.push("imports a file whose name is computed");
      }
    }
    if (ts.isIdentifier(node) && hooks.has(node.text) && !ts.isTypeQueryNode(node.parent)) {
      const call = ts.isCallExpression(node.parent) && node.parent.expression === node ? node.parent : null;
      const namespace = call?.arguments[0];
      if (namespace && ts.isStringLiteralLike(namespace)) {
        result.namespaces.push(namespace.text.split(".")[0]);
      } else {
        result.unreadable.push("uses useTranslations without a namespace written as a string");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

/** Files already read, by path and content: the tests check the project many times over, with one file changed. */
const read = new Map<string, Module>();

function moduleAt(files: SourceFiles, file: string): Module {
  const key = `${file}\n${files[file]}`;
  const known = read.get(key) ?? readModule(file, files[file]);
  read.set(key, known);
  return known;
}

/** The function a file exports by default, whether it is declared there or named by `export default`. */
function defaultExport(source: ts.SourceFile): ts.Node | null {
  const named = (name: string) =>
    source.statements.find((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === name) ??
    source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name) ??
    null;
  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)
    ) {
      return statement;
    }
    if (ts.isExportAssignment(statement)) {
      return ts.isIdentifier(statement.expression) ? named(statement.expression.text) : statement.expression;
    }
  }
  return null;
}

type Provider = { file: string; namespaces: string[] };

/** What the `ClientMessages` of a layout sends, or null without one. It must hold all that the layout renders. */
function readProvider(file: string, source: ts.SourceFile, problems: string[]): Provider | null {
  if (!source.text.includes(PROVIDER)) {
    return null;
  }
  const providers: string[][] = [];
  const outside = new Set<string>();

  const visit = (node: ts.Node, inside: boolean): void => {
    let within = inside;
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (tag !== PROVIDER && /^[A-Z]/.test(tag) && !inside) {
        outside.add(`<${tag}>`);
      }
    }
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === PROVIDER) {
      within = true;
      const attribute = node.openingElement.attributes.properties.find(
        (property): property is ts.JsxAttribute =>
          ts.isJsxAttribute(property) && property.name.getText(source) === "namespaces",
      );
      const value = attribute?.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression;
      if (value && ts.isArrayLiteralExpression(value) && value.elements.every(ts.isStringLiteralLike)) {
        providers.push(value.elements.map((element) => (element as ts.StringLiteralLike).text));
      } else {
        problems.push(`${file}: write the namespaces of ${PROVIDER} there, as an array of strings`);
      }
    }
    if (ts.isJsxExpression(node) && node.expression?.getText(source) === "children" && !inside) {
      outside.add("{children}");
    }
    ts.forEachChild(node, (child) => visit(child, within));
  };
  const component = defaultExport(source);
  if (component) {
    visit(component, false);
  }

  if (providers.length !== 1) {
    problems.push(`${file}: use ${PROVIDER} once, in the component exported by default`);
  }
  if (outside.size > 0) {
    problems.push(`${file}: ${PROVIDER} must hold all that the layout renders, not leave ${[...outside].join(", ")} out`);
  }
  return { file, namespaces: providers[0] ?? [] };
}

/** What is wrong, one sentence each: a namespace that is missing, one sent for nothing, or code it cannot read. */
export function clientMessageProblems(files: SourceFiles): string[] {
  const problems: string[] = [];
  const moduleOf = (file: string) => moduleAt(files, file);

  const rendered = Object.keys(files).filter((file) => file.startsWith(`${APP}/`) && RENDERED.test(path.posix.basename(file)));
  const providers = new Map<string, Provider>();
  for (const file of rendered.filter((name) => LAYOUT.test(path.posix.basename(name)))) {
    const provider = readProvider(file, moduleOf(file).source, problems);
    if (provider) {
      providers.set(path.posix.dirname(file), provider);
    }
  }
  /** A provider replaces the one above it: only the nearest counts. */
  const providerOf = (file: string): Provider | null => {
    for (let dir = path.posix.dirname(file); dir.startsWith(APP); dir = path.posix.dirname(dir)) {
      const provider = providers.get(dir);
      if (provider) {
        return provider;
      }
    }
    return null;
  };

  const needed = new Map<Provider | null, Set<string>>();
  const reported = new Set<string>();
  const reportOnce = (key: string, problem: string) => {
    if (!reported.has(key)) {
      reported.add(key);
      problems.push(problem);
    }
  };

  for (const entry of rendered) {
    const provider = providerOf(entry);
    const names = needed.get(provider) ?? new Set<string>();
    needed.set(provider, names);
    const seen = new Set<string>();

    const walk = (file: string, side: Side, trail: string[]): void => {
      const { side: declared, imports, namespaces, unreadable } = moduleOf(file);
      const actual = declared ?? side;
      if (seen.has(`${actual}:${file}`)) {
        return;
      }
      seen.add(`${actual}:${file}`);
      const chain = [...trail, file];
      if (actual === "browser") {
        const where = provider ? `the ${PROVIDER} of ${provider.file}` : `a ${PROVIDER} in a layout above it`;
        for (const namespace of namespaces) {
          names.add(namespace);
          if (!provider?.namespaces.includes(namespace)) {
            reportOnce(
              `${provider?.file} ${namespace}`,
              `"${namespace}" is read in the browser but not sent there: add it to ${where} (${chain.join(" → ")})`,
            );
          }
        }
        unreadable.forEach((reason) => reportOnce(`${file} ${reason}`, `${file} runs in the browser and ${reason}`));
      }
      for (const specifier of imports) {
        const target = resolveImport(files, file, specifier);
        if (target) {
          walk(target, actual, chain);
        }
      }
    };
    walk(entry, "server", []);
  }

  for (const file of Object.keys(files)) {
    const { refused, source } = moduleOf(file);
    refused.forEach((reason) => problems.push(`${file} ${reason}`));
    const isLayout = file.startsWith(`${APP}/`) && LAYOUT.test(path.posix.basename(file));
    if (file !== PROVIDER_FILE && !isLayout && new RegExp(`<${PROVIDER}\\b`).test(source.text)) {
      problems.push(`${file} uses ${PROVIDER}, which only a layout may`);
    }
  }
  for (const provider of providers.values()) {
    const unused = provider.namespaces.filter((namespace) => !needed.get(provider)?.has(namespace));
    unused.forEach((namespace) =>
      problems.push(`"${namespace}" is sent by ${provider.file} but nothing reads it in the browser: remove it`),
    );
  }
  return problems;
}
