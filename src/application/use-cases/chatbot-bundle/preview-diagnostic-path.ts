import schema from "@/domain/chatbot-bundle/schema-v1.json";

// Diagnostic paths are projected against the executable schema. Only a
// property that exists at the current structural position, or a bounded array
// index, may be echoed. Dynamic object keys (record data, template params,
// mapping payloads, fieldUsage, etc.) are truncated to their safe parent.
type Node = Record<string, unknown>;
const root = schema as Node;

function record(value: unknown): value is Node {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function dereference(value: unknown, seen: ReadonlySet<string> = new Set()): Node[] {
  if (!record(value)) return [];
  const ref = value.$ref;
  if (typeof ref === "string" && ref.startsWith("#/$defs/")) {
    if (seen.has(ref)) return [];
    const definitions = root.$defs;
    if (!record(definitions)) return [];
    const target = definitions[decodeURIComponent(ref.slice("#/$defs/".length))];
    return dereference(target, new Set([...seen, ref]));
  }
  const nodes = [value];
  for (const key of ["oneOf", "anyOf", "allOf"]) {
    const alternatives = value[key];
    if (Array.isArray(alternatives))
      for (const alternative of alternatives) nodes.push(...dereference(alternative, seen));
  }
  return nodes;
}

function unique(nodes: Node[]): Node[] {
  return [...new Set(nodes)];
}

function descend(nodes: Node[], segment: string): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    const properties = node.properties;
    if (record(properties) && Object.hasOwn(properties, segment))
      out.push(...dereference(properties[segment]));
    if (node.type === "array" && /^(0|[1-9][0-9]{0,5})$/.test(segment))
      out.push(...dereference(node.items));
  }
  return unique(out);
}

export function publicDiagnosticPath(path: string): string {
  if (!path.startsWith("/")) return "";
  const out: string[] = [];
  let nodes = dereference(root);
  for (const part of path.slice(1).split("/")) {
    if (out.length >= 32) break;
    const next = descend(nodes, part);
    if (next.length === 0) break;
    out.push(part);
    nodes = next;
  }
  return out.length ? `/${out.join("/")}` : "";
}
