// Turns pages of the Trigger.dev dashboard (Remix) into Inertia pages.
//
//   bun convert/convert.ts <checkout of trigger.dev, installed and with its Prisma clients generated>
//
// For each route in routes.ts it keeps the component and what it reaches, and nothing else: loaders, actions and all server
// code go. Each file lands under src/dashboard/ at the path it had under app/, so `~/` still names it. What a loader gave
// becomes a prop with the name of its route, and its type, asked of the TypeScript checker, goes to data.gen.ts.
// A file in src/dashboard/ that does not begin with NOTICE is ours: it is used as it is and never written over. That is how
// a part is replaced, and how the few APIs of Remix the pages call are answered (~/remix).
// What it could not turn is printed at the end, and fails the run.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import type * as TS from "typescript";
import { PATCHES, PAGES, RENAMED, routeKey } from "./routes.ts";
import { TypeWriter } from "./types.ts";

const repo = resolve(process.argv[2] ?? "");
const webapp = join(repo, "apps/webapp");
const app = join(webapp, "app");
if (!existsSync(app)) throw new Error("usage: bun convert/convert.ts <checkout of trigger.dev 4.9.10>");
const out = resolve(import.meta.dir, "../src/dashboard");
const pagesOut = resolve(import.meta.dir, "../src/pages");
const load = createRequire(join(webapp, "package.json"));
const ts = load("typescript-legacy-api") as typeof TS;

const NOTICE = "// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE)";
const REMIX = new Set(["@remix-run/react", "@remix-run/node", "@remix-run/server-runtime", "@remix-run/router", "remix-typedjson"]);
const isRemix = (name: string) => REMIX.has(name) || name.startsWith("remix-utils");
/** Exports of a route a page uses. The rest runs on the server, or only Remix reads it. */
const ROUTE_EXPORTS = ["default", "meta", "shouldRevalidate"];

type Route = { parentId: string; path?: string; index?: boolean; file: string };
const { flatRoutes } = load("@remix-run/dev/dist/config/flat-routes.js") as { flatRoutes(app: string, ignored: string[]): Record<string, Route> };
const routes = flatRoutes(app, ["**/.*", "**/*.e2e.test.*"]);
const chainOf = (id: string): string[] => (id === "root" || !routes[id] ? [] : [...chainOf(routes[id].parentId), id]);
const pathOf = (id: string) => `/${chainOf(id).map((r) => routes[r]!.path).filter(Boolean).join("/")}`;
const routeOfFile = new Map(Object.entries(routes).map(([id, r]) => [join(app, r.file), id]));
routeOfFile.set(join(app, "root.tsx"), "root");

for (const page of PAGES) if (!routes[page.route]) throw new Error(`no route ${page.route}`);

// ---- The program: the routes, and one file more whose types name what we ask the checker.
const config = ts.getParsedCommandLineOfConfigFile(join(webapp, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); } })!;
const options: TS.CompilerOptions = { ...config.options, types: ["node"], noEmit: true, paths: { ...config.options.paths } };
// Packages that name their build, which a checkout does not have.
for (const folder of ["packages", "internal-packages"])
  for (const dir of readdirSync(join(repo, folder))) {
    const at = join(repo, folder, dir);
    if (!existsSync(join(at, "package.json")) || !existsSync(join(at, "src/index.ts"))) continue;
    const { name } = JSON.parse(readFileSync(join(at, "package.json"), "utf8")) as { name: string };
    if (!["@trigger.dev/core", "@trigger.dev/sdk"].includes(name)) options.paths![name] = [join(at, "src/index.ts")];
  }
const resolveCache = ts.createModuleResolutionCache(webapp, (x) => x, options);
const resolveModule = (name: string, from: string) =>
  ts.resolveModuleName(name, from, options, ts.sys, resolveCache).resolvedModule?.resolvedFileName;

const isOurs = (rel: string) => {
  const file = join(out, rel);
  return existsSync(file) && !readFileSync(file, "utf8").startsWith(NOTICE);
};
const problems: string[] = [];

/** Where a file of the original lands under src/dashboard/, or null when it stays a package. */
function placeOf(file: string): string | null {
  if (file.startsWith(`${app}/`)) return relative(app, file);
  const internal = file.match(/\/(?:internal-packages|packages(?=\/plugins\/))\/([^/]+)\/(?:src\/)?(.+)$/);
  return internal && !file.includes("/generated/") ? `internal/${internal[1]}/${internal[2]}` : null;
}
const isServer = (file: string) => /\.server\.tsx?$|\/eventRepository\.types\.ts$/.test(file) || /\/internal-packages\/(run-ops-database|run-archive-database|database|run-engine|run-store|schedule-engine|redis|cache|tracing|clickhouse|replication|webhook-engine|dashboard-agent-db|dashboard-agent)\//.test(file);

/** Names the checker is asked about, each an alias in one virtual file. */
const asked = new Map<string, { alias: string; text: string }>();
function ask(key: string, text: string) {
  if (!asked.has(key)) asked.set(key, { alias: `T${asked.size}`, text });
  return key;
}

type Need = { file: string; names: Set<string> };
type Unit = { file: string; place: string; needs: Set<string>; text: string };

const roots = [...new Set(["root", ...PAGES.flatMap((p) => chainOf(p.route)), ...PAGES.flatMap((p) => p.data ?? [])])];
const program0 = ts.createProgram(roots.map((id) => join(app, id === "root" ? "root.tsx" : routes[id]!.file)).concat(join(webapp, "remix.env.d.ts"), join(webapp, "global.d.ts")), options);
const checker = program0.getTypeChecker();

// ---- Which statements of a file are kept, starting from the exports asked of it.
type FileInfo = {
  source: TS.SourceFile;
  /** Statements that declare each top-level name: a value and a type may share one. */
  declares: Map<string, TS.Statement[]>;
  imports: Map<string, { statement: TS.ImportDeclaration; from: string; imported: string; typeOnly: boolean }>;
  exports: Map<string, string>;
  /** `export ... from` */
  passes: { from: string; names: Map<string, string> | null; typeOnly: boolean }[];
};
const infos = new Map<string, FileInfo>();
function infoOf(file: string): FileInfo {
  const known = infos.get(file);
  if (known) return known;
  const source = program0.getSourceFile(file) ?? ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
  const info: FileInfo = { source, declares: new Map(), imports: new Map(), exports: new Map(), passes: [] };
  const exported = (s: TS.Statement) => ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  const isDefault = (s: TS.Statement) => ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
  const bind = (name: TS.BindingName, add: (n: string) => void): void => {
    if (ts.isIdentifier(name)) add(name.text);
    else for (const e of name.elements) if (!ts.isOmittedExpression(e)) bind(e.name, add);
  };
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s)) {
      const from = (s.moduleSpecifier as TS.StringLiteral).text;
      const clause = s.importClause;
      if (!clause) continue;
      const typeOnly = clause.isTypeOnly;
      if (clause.name) info.imports.set(clause.name.text, { statement: s, from, imported: "default", typeOnly });
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) info.imports.set(clause.namedBindings.name.text, { statement: s, from, imported: "*", typeOnly });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings))
        for (const e of clause.namedBindings.elements) info.imports.set(e.name.text, { statement: s, from, imported: (e.propertyName ?? e.name).text, typeOnly: typeOnly || e.isTypeOnly });
    } else if (ts.isExportDeclaration(s)) {
      if (s.moduleSpecifier) {
        const names = s.exportClause && ts.isNamedExports(s.exportClause) ? new Map(s.exportClause.elements.map((e) => [e.name.text, (e.propertyName ?? e.name).text])) : null;
        info.passes.push({ from: (s.moduleSpecifier as TS.StringLiteral).text, names, typeOnly: s.isTypeOnly });
      } else if (s.exportClause && ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) info.exports.set(e.name.text, (e.propertyName ?? e.name).text);
    } else if (ts.isExportAssignment(s)) {
      info.declares.set("*default*", [s]);
      info.exports.set("default", "*default*");
    } else {
      const add = (n: string) => {
        info.declares.set(n, [...(info.declares.get(n) ?? []), s]);
        if (exported(s)) info.exports.set(isDefault(s) ? "default" : n, n);
      };
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name, add);
      else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && !s.name) add("*default*");
      else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) && s.name) add(s.name.text);
    }
  }
  infos.set(file, info);
  return info;
}

/** Names used in a node that mean something declared at the top of the file. */
function topLevelNames(info: FileInfo, node: TS.Node, skip?: (n: TS.Node) => boolean): Set<string> {
  const found = new Set<string>();
  const visit = (n: TS.Node) => {
    if (skip?.(n)) return;
    if (ts.isIdentifier(n) && (info.declares.has(n.text) || info.imports.has(n.text)) && !isPropertyName(n)) {
      if (!isShadowed(n)) found.add(n.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}
function isPropertyName(n: TS.Identifier) {
  const p = n.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return true;
  if (ts.isQualifiedName(p) && p.right === n) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isMethodSignature(p) || ts.isEnumMember(p)) && p.name === n) return true;
  if (ts.isJsxAttribute(p) && p.name === n) return true;
  if (ts.isBindingElement(p) && p.propertyName === n) return true;
  return false;
}
/** A parameter or a local with the same name hides the one at the top. */
function isShadowed(n: TS.Identifier) {
  if (!program0.getSourceFile(n.getSourceFile().fileName)) return false;
  const symbol = ts.isShorthandPropertyAssignment(n.parent) ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n);
  const d = symbol?.declarations?.[0];
  if (!d) return false;
  let top: TS.Node = d;
  while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent;
  if (d.getSourceFile() !== n.getSourceFile()) return false;
  if (ts.isImportDeclaration(top)) return false;
  // Declared inside some statement: hidden unless that is where the top-level name itself is bound.
  if (ts.isVariableDeclaration(d) || ts.isBindingElement(d)) {
    let list: TS.Node = d;
    while (!ts.isVariableDeclarationList(list) && list.parent) list = list.parent;
    return !(list.parent && ts.isVariableStatement(list.parent) && ts.isSourceFile(list.parent.parent));
  }
  return !ts.isSourceFile(d.parent);
}

const units = new Map<string, Unit>();
const queue: string[] = [];
/** Asks a file for one of its exports, and says where it is found now. */
function need(file: string, name: string) {
  const place = placeOf(file)!;
  if (isOurs(place)) return readOurs(place);
  let unit = units.get(file);
  if (!unit) units.set(file, (unit = { file, place, needs: new Set(), text: "" }));
  if (!unit.needs.has(name)) {
    unit.needs.add(name);
    if (!queue.includes(file)) queue.push(file);
  }
}

const usedPackages = new Set<string>();
const assets = new Map<string, string>();
const read = new Set<string>();
/** A file of ours may use files of the original: they are brought too. */
function readOurs(place: string) {
  if (read.has(place)) return;
  read.add(place);
  const file = join(out, place);
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
  for (const s of source.statements) {
    if ((!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) || !s.moduleSpecifier) continue;
    const from = (s.moduleSpecifier as TS.StringLiteral).text;
    if (!from.startsWith("~/")) {
      if (!from.startsWith(".") && !from.startsWith("react") && !from.startsWith("@inertiajs")) usedPackages.add(from);
      continue;
    }
    const mine = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((x) => from.slice(2) + x).find((x) => existsSync(join(out, x)) && /\.tsx?$/.test(x) && isOurs(x));
    if (mine) {
      readOurs(mine);
      continue;
    }
    if (from === "~/data.gen") continue;
    if (isAsset(from)) {
      bringAsset(from, join(app, place));
      continue;
    }
    const target = resolveModule(from, join(app, "root.tsx"));
    if (!target) {
      problems.push(`${place} (ours): nothing at ${from}`);
      continue;
    }
    const names = ts.isImportDeclaration(s)
      ? [...(s.importClause?.name ? ["default"] : []), ...(s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) ? s.importClause.namedBindings.elements.map((e) => (e.propertyName ?? e.name).text) : s.importClause?.namedBindings ? ["*"] : [])]
      : s.exportClause && ts.isNamedExports(s.exportClause) ? s.exportClause.elements.map((e) => (e.propertyName ?? e.name).text) : ["*"];
    for (const name of names) need(target, name);
  }
}
const isAsset = (from: string) => /\.(svg|png|css|jpg|webp|gif)(\?.*)?$/.test(from);
function bringAsset(from: string, at: string): string {
  if (!from.startsWith("~/") && !from.startsWith(".")) return from;
  const [path = "", query] = from.split("?");
  const file = path.startsWith("~/") ? join(app, path.slice(2)) : resolve(dirname(at), path);
  const place = relative(app, file);
  if (!existsSync(join(out, place)) || assets.has(place)) assets.set(place, file);
  return `~/${place}${query ? `?${query}` : ""}`;
}
const specifier = (place: string) => `~/${place.replace(/(\/index)?\.tsx?$/, "")}`;
const serverTypes = new Map<string, string>();

function convertFile(unit: Unit) {
  const info = infoOf(unit.file);
  const { source } = info;
  const routeId = routeOfFile.get(unit.file);
  const kept = new Set<TS.Statement>();
  const used = new Set<string>();
  const edits: { start: number; end: number; text: string }[] = [];
  const pending: string[] = [];
  const reexports: string[] = [];
  const passed: string[] = [];

  const loaderKey = (name: string): string | null => {
    // `typeof loader`, here or imported from a route.
    if (routeId && (name === "loader" || name === "action") && info.declares.has(name)) return name === "loader" ? routeKey(routeId) : `${routeKey(routeId)}Action`;
    const imported = info.imports.get(name);
    if (!imported || (imported.imported !== "loader" && imported.imported !== "action")) return null;
    const file = resolveModule(imported.from, unit.file);
    const id = file && routeOfFile.get(file);
    if (!id) return null;
    const key = imported.imported === "loader" ? routeKey(id) : `${routeKey(id)}Action`;
    ask(`data:${key}`, dataType(id, imported.imported));
    return key;
  };
  const isLoaderQuery = (n: TS.Node): n is TS.TypeQueryNode => ts.isTypeQueryNode(n) && ts.isIdentifier(n.exprName) && loaderKey(n.exprName.text) !== null;

  /**
   * What the checker is asked instead of bringing the server's own type: `keyof Prisma.Table`, and
   * `Awaited<ReturnType<Presenter["call"]>>` or `ReturnType<typeof readSomething>`.
   */
  const serverPart = (n: TS.Node): { id: string; type: string } | null => {
    const ofServer = (name: string) => {
      const from = info.imports.get(name);
      const file = from && resolveModule(from.from, unit.file);
      if (!from || isRemix(from.from) || !file || (placeOf(file) === null ? !file.startsWith(repo) || file.includes("/node_modules/") : !isServer(file))) return null;
      return `import(${JSON.stringify(file.replace(/\.tsx?$/, ""))}).${from.imported}`;
    };
    if (ts.isTypeOperatorNode(n) && n.operator === ts.SyntaxKind.KeyOfKeyword && ts.isTypeReferenceNode(n.type) && ts.isQualifiedName(n.type.typeName) && ts.isIdentifier(n.type.typeName.left)) {
      const { left, right } = n.type.typeName;
      const whole = ofServer(left.text);
      return whole && { id: `${right.text}Key`, type: `keyof ${whole}.${right.text}` };
    }
    const wrapper = ts.isTypeReferenceNode(n) && /^(Awaited|ReturnType)$/.exec(n.typeName.getText(source))?.[0];
    if (!wrapper || !ts.isTypeReferenceNode(n) || !n.typeArguments?.[0]) return null;
    const inner = n.typeArguments[0];
    const deeper = serverPart(inner);
    if (deeper) return { id: deeper.id, type: `${wrapper}<${deeper.type}>` };
    if (wrapper !== "ReturnType") return null;
    if (ts.isTypeQueryNode(inner) && ts.isIdentifier(inner.exprName) && !loaderKey(inner.exprName.text)) {
      const whole = ofServer(inner.exprName.text);
      return whole && { id: `ResultOf_${inner.exprName.text}`, type: `ReturnType<typeof ${whole}>` };
    }
    if (ts.isIndexedAccessTypeNode(inner) && ts.isTypeReferenceNode(inner.objectType) && ts.isIdentifier(inner.objectType.typeName)) {
      const whole = ofServer(inner.objectType.typeName.text);
      const part = inner.indexType.getText(source);
      return whole && { id: `ResultOf_${inner.objectType.typeName.text}_${part.replace(/\W/g, "")}`, type: `ReturnType<${whole}[${part}]>` };
    }
    return null;
  };
  /** Brings what a loaded module is asked for: `.then((m) => m.Part)`, `const { Part } = await import()`, or its default. */
  const bringLoaded = (n: TS.Node, from: string) => {
    const names = new Set<string>();
    if (ts.isImportTypeNode(n)) {
      names.add(n.qualifier?.getText(source) ?? "default");
      return [...names].map((name) => bring(from, name, true))[0]!;
    }
    let up = n.parent;
    if (ts.isAwaitExpression(up)) up = up.parent;
    if (ts.isVariableDeclaration(up) && ts.isObjectBindingPattern(up.name)) for (const e of up.name.elements) names.add((e.propertyName ?? e.name).getText(source));
    const then = ts.isPropertyAccessExpression(up) && ts.isCallExpression(up.parent) ? up.parent.arguments[0] : undefined;
    if (then && ts.isArrowFunction(then) && then.parameters[0]) {
      const module = then.parameters[0].name;
      if (ts.isObjectBindingPattern(module)) for (const e of module.elements) names.add((e.propertyName ?? e.name).getText(source));
      else for (const [, name] of then.body.getText(source).matchAll(new RegExp(`\\b${module.getText(source)}\\.(\\w+)`, "g"))) names.add(name!);
    }
    // Not said where it is loaded (`load().then(...)` elsewhere): its default, or all of it.
    const file = names.size ? undefined : resolveModule(from, unit.file);
    const rest = file && placeOf(file) && !infoOf(file).exports.has("default") ? "*" : "default";
    return [...(names.size ? names : [rest])].map((name) => bring(from, name, false))[0]!;
  };

  const scan = (s: TS.Statement) => {
    const visit = (n: TS.Node) => {
      if (isLoaderQuery(n)) {
        const key = loaderKey((n.exprName as TS.Identifier).text)!;
        if (routeId) for (const kind of ["loader", "action"]) if (key === (kind === "loader" ? routeKey(routeId) : `${routeKey(routeId)}Action`)) ask(`data:${key}`, dataType(routeId, kind));
        edits.push({ start: n.getStart(source), end: n.end, text: `RouteData["${key}"]` });
        used.add("RouteData");
        // The hook has to know, when it runs, whose data it gives.
        const call = n.parent;
        // `ReturnType<typeof loader>`: the data itself.
        if (ts.isTypeReferenceNode(call) && call.typeName.getText(source) === "ReturnType") {
          edits.pop();
          edits.push({ start: call.getStart(source), end: call.end, text: `RouteData["${key}"]` });
        } else if (ts.isCallExpression(call) && call.typeArguments?.[0] === n && ts.isIdentifier(call.expression) && !/^(useTypedMatch|pageMeta)/.test(call.expression.text)) {
          const at = call.arguments.length ? call.arguments[0]!.getStart(source) : call.end - 1;
          edits.push({ start: at, end: at, text: `"${key}"${call.arguments.length ? ", " : ""}` });
        }
        return;
      }
      // The same with no `typeof loader`: the route's own data.
      if (ts.isCallExpression(n) && /^use(Typed)?LoaderData$/.test(n.expression.getText(source)) && !n.arguments.length && !(n.typeArguments?.[0] && isLoaderQuery(n.typeArguments[0]))) {
        if (routeId) edits.push({ start: n.arguments.end, end: n.arguments.end, text: `"${routeKey(routeId)}"` });
        else problems.push(`${unit.place}: ${n.getText(source)} does not say whose data it reads`);
      }
      // `useReducer<Reducer<State, Action>>` is `useReducer<State, [Action]>` in React 19.
      const reducer = ts.isCallExpression(n) && n.expression.getText(source) === "useReducer" && n.typeArguments?.length === 1 ? n.typeArguments[0]! : undefined;
      if (reducer && ts.isTypeReferenceNode(reducer) && reducer.typeName.getText(source) === "Reducer" && reducer.typeArguments?.length === 2)
        edits.push({ start: reducer.getStart(source), end: reducer.end, text: `${reducer.typeArguments[0]!.getText(source)}, [${reducer.typeArguments[1]!.getText(source)}]` });
      // React 19 asks for the first value of a ref, and says that a ref may be null.
      if (ts.isCallExpression(n) && /^(React\.)?useRef$/.test(n.expression.getText(source)) && !n.arguments.length) edits.push({ start: n.arguments.end, end: n.arguments.end, text: "undefined" });
      if (ts.isTypeReferenceNode(n) && /^(React\.)?RefObject$/.test(n.typeName.getText(source)) && n.typeArguments?.length === 1 && !/\bnull\b/.test(n.typeArguments[0]!.getText(source))) edits.push({ start: n.typeArguments[0]!.end, end: n.typeArguments[0]!.end, text: " | null" });
      const part = serverPart(n);
      if (part) {
        ask(`type:${part.id}`, part.type);
        edits.push({ start: n.getStart(source), end: n.end, text: `import("~/data.gen").${part.id}` });
        return;
      }
      // `import("./part")`, loaded when it is first shown, or named in a type.
      const loaded = ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword ? n.arguments[0] : ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) ? n.argument.literal : undefined;
      if (loaded && ts.isStringLiteral(loaded)) edits.push({ start: loaded.getStart(source), end: loaded.end, text: JSON.stringify(bringLoaded(n, loaded.text)) });
      ts.forEachChild(n, visit);
    };
    visit(s);
    for (const name of topLevelNames(info, s, (n) => isLoaderQuery(n) || serverPart(n) !== null)) {
      if (!used.has(name)) {
        used.add(name);
        pending.push(name);
      }
    }
  };
  const keep = (s: TS.Statement) => {
    if (kept.has(s)) return;
    kept.add(s);
    scan(s);
  };

  for (const name of unit.needs.has("*") ? new Set([...unit.needs, ...info.exports.keys()]) : unit.needs) {
    if (name === "*") {
      for (const p of info.passes) passOn(p, null);
      continue;
    }
    const local = info.exports.get(name);
    if (local !== undefined) {
      pending.push(local);
      if (!used.has(local)) used.add(local);
      const direct = info.declares.get(local)?.some((s) => ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
      if (!direct && local !== "*default*") reexports.push(local === name ? name : `${local} as ${name}`);
      continue;
    }
    const pass = info.passes.find((p) => p.names?.has(name)) ?? info.passes.find((p) => p.names === null && exportsName(p.from, unit.file, name));
    if (pass) passOn(pass, name);
    else problems.push(`${unit.place}: no export ${name}`);
  }
  function passOn(p: FileInfo["passes"][number], name: string | null) {
    const imported = name === null ? "*" : (p.names?.get(name) ?? name);
    const from = bring(p.from, imported, p.typeOnly);
    if (from === "SERVER") {
      const id = serverName(p.from, imported, serverTypes.get(`${p.from}#${imported}`)!);
      return void passed.push(`export type { ${id === name ? id : `${id} as ${name}`} } from "~/data.gen";`);
    }
    if (name === null && p.names === null) passed.push(`export * from "${from}";`);
    else if (name === null) for (const [k, v] of p.names!) (bring(p.from, v, p.typeOnly), passed.push(`export ${p.typeOnly || isType(p.from, v) ? "type " : ""}{ ${v === k ? k : `${v} as ${k}`} } from "${from}";`));
    else passed.push(`export ${p.typeOnly || isType(p.from, imported) ? "type " : ""}{ ${imported === name ? name : `${imported} as ${name}`} } from "${from}";`);
  }
  function isType(from: string, name: string): boolean {
    const file = resolveModule(from, unit.file);
    const at = file && infoOf(file);
    const found = at && at.declares.get(at.exports.get(name) ?? "");
    return !!found && found.every((s) => ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s));
  }
  /** Brings what an import names, and gives the module to import it from. */
  function bring(from: string, imported: string, typeOnly: boolean): string {
    if (isRemix(from)) return "~/remix";
    // The enums of the database, which the pages show.
    if (from === "@trigger.dev/database" && !typeOnly) return "~/database";
    const file = resolveModule(from, unit.file);
    if (isAsset(from)) return bringAsset(from, unit.file);
    if (!file) {
      usedPackages.add(from);
      return from;
    }
    const place = placeOf(file);
    if (place === null && !/\/internal-packages\//.test(file) && !/\/packages\/(rbac|sso)\//.test(file)) {
      usedPackages.add(from);
      return from;
    }
    if (place !== null && isOurs(place)) {
      readOurs(place);
      return specifier(place);
    }
    if ((place === null || isServer(file)) && typeOnly) {
      serverTypes.set(`${from}#${imported}`, file);
      return "SERVER";
    }
    if (place === null) {
      problems.push(`${unit.place}: ${imported} of ${from} is server code; write it by hand`);
      return from;
    }
    if (isServer(file)) problems.push(`${unit.place}: ${imported} of ${place} is server code; write ${place} by hand, or the file that uses it`);
    else need(file, imported);
    return specifier(place);
  }

  while (pending.length) {
    const name = pending.pop()!;
    const declared = info.declares.get(name);
    for (const s of declared ?? []) keep(s);
    // `Component.displayName = ...` goes with the component.
    if (declared) for (const extra of source.statements) if (ts.isExpressionStatement(extra) && !kept.has(extra) && topLevelNames(info, extra).has(name)) keep(extra);
  }

  // `declare global` goes with whatever is kept.
  if (kept.size) for (const s of source.statements) if (ts.isModuleDeclaration(s) && s.flags & ts.NodeFlags.GlobalAugmentation) keep(s);

  // ---- The imports the kept code still uses.
  const lines = new Map<string, { value: Set<string>; type: Set<string>; other: string[] }>();
  const line = (from: string) => lines.get(from) ?? lines.set(from, { value: new Set(), type: new Set(), other: [] }).get(from)!;
  for (const name of used) {
    if (name === "RouteData") {
      line("~/data.gen").type.add("RouteData");
      continue;
    }
    const i = info.imports.get(name);
    if (!i) continue;
    const valueUse = reexports.some((r) => r.split(" ")[0] === name) || [...kept].some((s) => usesAsValue(info, s, name));
    const typeOnly = i.typeOnly || !valueUse;
    const from = bring(i.from, i.imported, typeOnly);
    if (from === "SERVER") {
      const id = serverName(i.from, i.imported, serverTypes.get(`${i.from}#${i.imported}`)!);
      line("~/data.gen").type.add(id === name ? name : `${id} as ${name}`);
    } else if (i.imported === "*") line(from).other.push(`import ${typeOnly ? "type " : ""}* as ${name} from "${from}";`);
    else if (i.imported === "default") line(from).other.push(`import ${typeOnly ? "type " : ""}${name} from "${from}";`);
    else line(from)[typeOnly ? "type" : "value"].add(i.imported === name ? name : `${i.imported} as ${name}`);
  }
  const header: string[] = [];
  // Imports with no names (styles, fonts).
  for (const s of source.statements) if (ts.isImportDeclaration(s) && !s.importClause) header.push(s.getText(source));
  for (const [from, l] of [...lines].sort(([a], [b]) => (a < b ? -1 : 1))) {
    header.push(...l.other);
    const names = [...[...l.value].sort(), ...[...l.type].sort().map((n) => (l.value.size ? `type ${n}` : n))];
    if (names.length) header.push(`import ${l.value.size ? "" : "type "}{ ${names.join(", ")} } from "${from}";`);
  }

  let body = "";
  for (const s of source.statements) {
    if (!kept.has(s)) continue;
    const start = s.getFullStart();
    let text = source.text.slice(start, s.end);
    for (const e of edits.filter((e) => e.start >= start && e.end <= s.end).sort((a, b) => b.start - a.start || b.end - a.end)) text = text.slice(0, e.start - start) + e.text + text.slice(e.end - start);
    body += text;
  }
  const names = [...new Set(reexports)];
  unit.text = [`${NOTICE}: ${relative(repo, unit.file)}.`, ...header, ...new Set(passed), body.replace(/^\s*\n/, "\n"), names.length ? `export { ${names.join(", ")} };` : ""].filter((x) => x !== "").join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

function exportsName(from: string, at: string, name: string): boolean {
  const file = resolveModule(from, at);
  if (!file) return false;
  const i = infoOf(file);
  return i.exports.has(name) || i.passes.some((p) => p.names?.has(name) || (p.names === null && exportsName(p.from, file, name)));
}
function usesAsValue(info: FileInfo, node: TS.Node, name: string): boolean {
  let found = false;
  const visit = (n: TS.Node) => {
    if (found) return;
    if (ts.isIdentifier(n) && n.text === name && !isPropertyName(n) && !isShadowed(n)) return void (found = true);
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}
const serverNames = new Map<string, string>();
function serverName(from: string, imported: string, file: string) {
  const key = `${file}#${imported}`;
  const known = serverNames.get(key);
  if (known) return known;
  let id = imported;
  for (let i = 2; [...serverNames.values()].includes(id); i += 1) id = `${imported}${i}`;
  serverNames.set(key, id);
  ask(`type:${id}`, `import(${JSON.stringify(file.replace(/\.tsx?$/, ""))}).${imported}`);
  return id;
}
/** What a loader or an action gives the browser. */
function dataType(id: string, kind: string) {
  const file = join(app, id === "root" ? "root.tsx" : routes[id]!.file).replace(/\.tsx?$/, "");
  return `Given<typeof import(${JSON.stringify(file)}).${kind}>`;
}

// ---- Go.
for (const id of roots) {
  const file = join(app, id === "root" ? "root.tsx" : routes[id]!.file);
  const { exports } = infoOf(file);
  if (id !== "root" && !PAGES.some((p) => p.data?.includes(id))) for (const name of ROUTE_EXPORTS) if (exports.has(name)) need(file, name);
  if (exports.has("loader")) ask(`data:${routeKey(id)}`, dataType(id, "loader"));
}
for (const place of ["remix/page.tsx", "remix/index.tsx", "root.tsx"]) readOurs(place);
while (queue.length) convertFile(units.get(queue.shift()!)!);

const virtual = join(webapp, "app/__asked.ts");
const askedText = `import type { UseDataFunctionReturn, TypedJsonResponse, TypedDeferredData } from "remix-typedjson";
import type { SerializeFrom } from "@remix-run/server-runtime";
type Answer<T> = T extends { typedjson(): Promise<infer U> } ? U : T extends { json(): Promise<infer U> } ? (unknown extends U ? never : U) : T extends TypedDeferredData<infer U> ? (unknown extends U ? T : U) : T;
type Given<F extends (...args: any[]) => any> = Answer<Awaited<ReturnType<F>>>;
${[...asked.values()].map((a) => `export type ${a.alias} = ${a.text};`).join("\n")}\n`;
const host = ts.createCompilerHost(options);
const { fileExists, readFile, getSourceFile } = host;
host.fileExists = (f) => f === virtual || fileExists(f);
host.readFile = (f) => (f === virtual ? askedText : readFile(f));
host.getSourceFile = (f, v, ...rest) => (f === virtual ? ts.createSourceFile(f, askedText, v, true) : (program0.getSourceFile(f) ?? getSourceFile(f, v, ...rest)));
const program1 = ts.createProgram([...program0.getRootFileNames(), virtual], options, host);
const writer = new TypeWriter(ts, program1.getTypeChecker());
const aliases = new Map(program1.getSourceFile(virtual)!.statements.filter(ts.isTypeAliasDeclaration).map((s) => [s.name.text, s]));
const data: string[] = [];
const types: string[] = [];
const shapes: string[] = [];
for (const [key, { alias }] of asked) {
  const type = program1.getTypeChecker().getTypeAtLocation(aliases.get(alias)!.name);
  const name = key.slice(key.indexOf(":") + 1);
  if (process.env.SAY) console.log(new Date().toISOString().slice(17, 23), key);
  const text = writer.write(type);
  if (text.length > 60_000) console.log(`${key}: ${text.length} characters`);
  if (text === "any" || text === "unknown") problems.push(`the type of ${key} is ${text}`);
  if (key.startsWith("data:")) {
    data.push(`  ${name}: ${text};`);
    const shape = writer.shape(type);
    if (shape) shapes.push(`  ${name}: ${JSON.stringify(shape)},`);
  } else types.push(`export type ${name} = ${text};`);
}

if (!process.argv.includes("--dry")) {
  mkdirSync(out, { recursive: true });
  const ledger = join(import.meta.dir, "written.json");
  const before: string[] = existsSync(ledger) ? JSON.parse(readFileSync(ledger, "utf8")) : [];
  for (const place of before) if (existsSync(join(out, place)) && !isOurs(place)) rmSync(join(out, place));
  const written: string[] = [];
  for (const unit of units.values()) {
    mkdirSync(dirname(join(out, unit.place)), { recursive: true });
    writeFileSync(join(out, unit.place), unit.text);
    written.push(unit.place);
  }
  writeFileSync(ledger, `${JSON.stringify(written.sort(), null, 1)}\n`);
  writeFileSync(join(out, "data.gen.ts"), `${NOTICE}: what its loaders give, asked of its types by convert/convert.ts.
/* eslint-disable */
export type RouteData = {
${data.sort().join("\n")}
};
export type Shape = { [key: string]: Shape | string };
/** Where in each route's data a text is a date (d), and what is not there is undefined rather than null (u). */
export const SHAPES: Record<string, Shape> = {
${shapes.sort().join("\n")}
};
${writer.named().join("\n")}
${types.sort().join("\n")}
`);
  for (const { file, from, to } of PATCHES) {
    const text = readFileSync(join(out, file), "utf8");
    if (text.split(from).length !== 2) problems.push(`patch of ${file}: ${JSON.stringify(from)} is not there exactly once`);
    else writeFileSync(join(out, file), text.replace(from, () => to));
  }
  for (const file of RENAMED) {
    const [notice, ...lines] = readFileSync(join(out, file), "utf8").split("\n");
    const text = lines.join("\n");
    const named = text.replace(/Trigger\.dev(?! CLI)/g, "trigger-on-blok");
    if (named === text) problems.push(`${file} does not say the original's name any more`);
    writeFileSync(join(out, file), `${notice}\n${named}`);
  }
  for (const [place, file] of assets) {
    mkdirSync(dirname(join(out, place)), { recursive: true });
    copyFileSync(file, join(out, place));
  }
  for (const page of PAGES) {
    const chain = chainOf(page.route).map((id) => ({ id, file: join(app, routes[id]!.file), exports: infoOf(join(app, routes[id]!.file)).exports })).filter((r) => r.exports.has("default"));
    const file = join(pagesOut, `${page.page}.tsx`);
    mkdirSync(dirname(file), { recursive: true });
    const name = (id: string) => routeKey(id).replace(/^./, (c) => c.toUpperCase());
    const modules = chain.map((r) => {
      const also = ROUTE_EXPORTS.slice(1).filter((x) => r.exports.has(x));
      const names = also.map((x) => `${x} as ${x}${name(r.id)}`).join(", ");
      const fields = [`id: "${r.id}"`, `key: "${routeKey(r.id)}"`, `path: "${pathOf(r.id)}"`, `component: ${name(r.id)}`, ...also.map((x) => `${x}: ${x}${name(r.id)}`)];
      return { import: `import ${name(r.id)}${names ? `, { ${names} }` : ""} from "${specifier(placeOf(r.file)!)}";`, entry: `  { ${fields.join(", ")} },` };
    });
    writeFileSync(file, `// Written by convert/convert.ts from convert/routes.ts.
import { routePage } from "~/remix/page";
${modules.map((m) => m.import).join("\n")}

export default routePage("${pathOf(page.route)}", [
${modules.map((m) => m.entry).join("\n")}
]);
`);
  }
  writeFileSync(join(pagesOut, "paths.gen.ts"), `// Written by convert/convert.ts from convert/routes.ts: the path of each page.
export const PATHS = [
${PAGES.map((p) => `  "${pathOf(p.route)}",`).join("\n")}
];
`);
}
console.log(`${units.size} files, ${[...units.values()].reduce((n, u) => n + u.text.split("\n").length, 0)} lines, ${data.length} loaders, ${types.length} server types`);
console.log(`packages: ${[...usedPackages].sort().join(" ")}`);
if (problems.length) {
  console.error(`\nnot turned (${new Set(problems).size}):\n${[...new Set(problems)].sort().map((p) => `- ${p}`).join("\n")}`);
  process.exitCode = 1;
}
