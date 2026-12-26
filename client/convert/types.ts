// Writes a type of the original's server out in full, so nothing of the server is left in it.
import type * as TS from "typescript";

/** Types of the platform that keep their name. */
const KEPT = new Set(["Date", "Map", "Set", "URL", "File", "Blob", "FormData", "Headers", "Uint8Array", "ReadableStream", "AbortSignal", "Error", "RegExp", "ReactNode", "ReactElement", "HTMLElement"]);

export class TypeWriter {
  private hoisted = new Map<TS.Type, string>();
  private bodies = new Map<string, string>();
  private stack: TS.Type[] = [];
  private done = new Map<TS.Type, string>();
  private shared = 0;
  private cut = false;
  constructor(private ts: typeof TS, private checker: TS.TypeChecker) {}

  named(): string[] {
    return [...this.bodies].map(([name, body]) => `type ${name} = ${body};`);
  }

  write(type: TS.Type): string {
    const { ts, checker } = this;
    const F = ts.TypeFlags;
    if (type.flags & F.Any) return "any";
    if (type.flags & F.Unknown) return "unknown";
    if (type.flags & F.Never) return "never";
    if (type.flags & F.BooleanLiteral) return checker.typeToString(type);
    if (type.flags & F.EnumLiteral && !type.isUnion()) return JSON.stringify((type as TS.LiteralType).value);
    if (type.isStringLiteral() || type.isNumberLiteral()) return JSON.stringify(type.value);
    if (type.flags & F.TemplateLiteral) return checker.typeToString(type);
    if (type.flags & (F.String | F.Number | F.Boolean | F.BigInt | F.Void | F.Undefined | F.Null | F.ESSymbol | F.BigIntLiteral)) return checker.typeToString(type);
    if (type.flags & (F.TypeParameter | F.Conditional | F.IndexedAccess | F.Index | F.Substitution)) {
      const base = checker.getBaseConstraintOfType(type);
      return base && base !== type ? this.write(base) : "any";
    }
    const name = (type.aliasSymbol ?? type.symbol)?.name;
    // What Prisma calls any JSON.
    if (name && /^(Json|Input|Output)?Json(Value|Object|Array)$|^JsonValue$/.test(name)) return "any";
    if (type.isUnion()) {
      const parts = type.types.map((t) => this.write(t));
      const all = new Set(parts);
      if (all.has("any")) return "any";
      if (all.size > 1) all.delete("never");
      if (all.delete("true") && all.delete("false")) all.add("boolean");
      return [...all].map((p) => (p.includes("=>") ? `(${p})` : p)).join(" | ");
    }
    // A text or a number with a mark on it.
    if (type.isIntersection()) {
      const plain = type.types.find((t) => t.flags & (F.StringLike | F.NumberLike | F.BooleanLike));
      // `Json & Preferences`: no text is both.
      if (plain) return type.types.some((t) => t !== plain && checker.getPropertiesOfType(t).length > 1) ? "never" : this.write(plain);
    }
    if (this.stack.includes(type)) {
      let id = this.hoisted.get(type);
      if (!id) this.hoisted.set(type, (id = `Recursive${this.hoisted.size + 1}`));
      return id;
    }
    if (this.bodies.has(this.hoisted.get(type) ?? "")) return this.hoisted.get(type)!;
    const known = this.done.get(type);
    if (known !== undefined) {
      // A long one that is met again gets a name.
      if (known.length < 1500 || known.startsWith("Array<")) return known;
      const id = `Shared${(this.shared += 1)}`;
      this.hoisted.set(type, id);
      this.bodies.set(id, known);
      return id;
    }
    if (this.stack.length > 24) {
      this.cut = true;
      return "any";
    }
    const outer = this.cut;
    this.cut = false;
    this.stack.push(type);
    const text = this.object(type, name);
    this.stack.pop();
    if (!this.cut) this.done.set(type, text);
    this.cut ||= outer;
    const id = this.hoisted.get(type);
    if (!id) return text;
    this.bodies.set(id, text);
    return id;
  }

  private object(type: TS.Type, name?: string): string {
    const { ts, checker } = this;
    if (checker.isTupleType(type)) return `[${checker.getTypeArguments(type as TS.TypeReference).map((t) => this.write(t)).join(", ")}]`;
    if (checker.isArrayType(type)) {
      const item = this.write(checker.getTypeArguments(type as TS.TypeReference)[0]!);
      return /[|&]|=>/.test(item) && !item.startsWith("{") ? `(${item})[]` : item.startsWith("{") ? `Array<${item}>` : `${item}[]`;
    }
    const symbol = type.symbol?.name;
    const args = () => checker.getTypeArguments(type as TS.TypeReference).map((t) => this.write(t));
    // A deferred value: `Await` of `~/remix` shows it when its prop comes.
    if (symbol === "Promise") return `Promise<${args()[0] ?? "any"}>`;
    if (symbol === "Prisma.Decimal" || symbol === "Decimal") return "number";
    if (symbol && KEPT.has(symbol) && type.symbol.declarations?.some((d) => /\/(lib\.[^/]+\.d\.ts|@types\/[^]+)$/.test(d.getSourceFile().fileName))) {
      if (symbol === "Map") return `Map<${args().slice(0, 2).join(", ")}>`;
      if (symbol === "Set") return `Set<${args()[0]}>`;
      return /^React/.test(symbol) ? `import("react").${symbol}` : symbol;
    }
    if (type.getCallSignatures().length && !type.getProperties().length) return "(...args: any[]) => any";
    const props = checker.getPropertiesOfType(type).filter((p) => !p.name.startsWith("__@") && !p.declarations?.some((d) => ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)));
    const index = checker.getIndexInfosOfType(type).map((i) => `[key: ${checker.typeToString(i.keyType)}]: ${this.write(i.type)}`);
    const fields = props.map((p) => {
      const t = checker.getTypeOfSymbol(p);
      const optional = p.flags & ts.SymbolFlags.Optional ? "?" : "";
      return `${/^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : JSON.stringify(p.name)}${optional}: ${this.write(t)}`;
    });
    return fields.length || index.length ? `{ ${[...fields, ...index].join("; ")} }` : "{}";
  }

  private shapes = new Map<TS.Type, Shape | null>();
  /**
   * What JSON cannot say of a type: which values are dates, and which are `undefined` rather than
   * `null` when they are not there. `{ tokens: { "*": { createdAt: "d", key: "u" } } }`.
   */
  shape(type: TS.Type): Shape | null {
    const { ts, checker } = this;
    const F = ts.TypeFlags;
    const open: TS.Type[] = [];
    const members = (t: TS.Type) => (t.isUnion() ? t.types : [t]);
    const value = (t: TS.Type, optional: boolean): Shape | null => {
      const all = members(t);
      const has = (flag: TS.TypeFlags) => all.some((x) => x.flags & flag);
      const marks = (has(F.Any | F.Unknown | F.Null) ? "" : optional || has(F.Undefined) ? "u" : "") + (all.some((x) => x.symbol?.name === "Date") ? "d" : "");
      const inside = visit(t);
      return marks || inside ? { ...(marks && { "": marks }), ...inside } : null;
    };
    const visit = (t: TS.Type): Shape | null => {
      if (open.includes(t) || open.length > 14) return null;
      if (t.isUnion()) return t.types.map(visit).reduce(joined, null);
      if (!(t.flags & (F.Object | F.Intersection)) || t.symbol?.name === "Date") return null;
      if (t.symbol?.name === "Promise") return visit(checker.getTypeArguments(t as TS.TypeReference)[0]!);
      if (t.getCallSignatures().length) return null;
      const known = this.shapes.get(t);
      if (known !== undefined) return known;
      open.push(t);
      const found: Shape = {};
      const add = (key: string, shape: Shape | null) => void (shape && (found[key] = joined(found[key] ?? null, shape)!));
      if (checker.isArrayType(t) || checker.isTupleType(t)) for (const x of checker.getTypeArguments(t as TS.TypeReference)) add("*", value(x, false));
      else {
        for (const p of checker.getPropertiesOfType(t)) if (p.name && !p.name.startsWith("__@")) add(p.name, value(checker.getTypeOfSymbol(p), !!(p.flags & ts.SymbolFlags.Optional)));
        for (const i of checker.getIndexInfosOfType(t)) add("*", value(i.type, false));
      }
      open.pop();
      const shape = Object.keys(found).length ? found : null;
      this.shapes.set(t, shape);
      return shape;
    };
    return visit(type);
  }
}

export type Shape = { [key: string]: Shape | string };
/** Of two members of a union. What one of them has as `null` stays as it came. */
function joined(a: Shape | string | null, b: Shape | string | null): Shape | null {
  if (!a || !b) return (a || b) as Shape | null;
  const all = { ...(a as Shape) };
  for (const [key, shape] of Object.entries(b as Shape)) all[key] = !(key in all) ? shape : key === "" ? [...new Set([...(all[""] as string), ...(shape as string)])].join("") : joined(all[key]!, shape)!;
  return all;
}
