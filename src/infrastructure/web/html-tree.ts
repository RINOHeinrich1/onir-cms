import { type DefaultTreeAdapterMap, parse } from "parse5";

export type HtmlNode = DefaultTreeAdapterMap["node"];
export type HtmlElement = DefaultTreeAdapterMap["element"];

function isElement(node: HtmlNode): node is HtmlElement {
  return "tagName" in node && typeof node.tagName === "string";
}

function isTextNode(node: HtmlNode): node is DefaultTreeAdapterMap["textNode"] {
  return "value" in node && typeof node.value === "string" && !("tagName" in node);
}

function childrenOf(node: HtmlNode): readonly HtmlNode[] {
  return "childNodes" in node ? node.childNodes : [];
}

export function parseHtml(html: string): HtmlNode {
  return parse(html);
}

export function getAttribute(element: HtmlElement, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return element.attrs.find((attribute) => attribute.name.toLowerCase() === wanted)?.value;
}

/** Parcourt les éléments dans l'ordre du document. */
export function collectElements(
  root: HtmlNode,
  predicate: (element: HtmlElement) => boolean,
  skipTags?: ReadonlySet<string>,
): HtmlElement[] {
  const found: HtmlElement[] = [];
  const stack: HtmlNode[] = [...childrenOf(root)].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (isElement(node)) {
      if (skipTags?.has(node.tagName.toLowerCase()) === true) continue;
      if (predicate(node)) found.push(node);
      for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
        const child = node.childNodes[index];
        if (child !== undefined) stack.push(child);
      }
    }
  }
  return found;
}

/** Texte des descendants, avec exclusion optionnelle de sous-arbres. */
export function textOf(node: HtmlNode, skipTags?: ReadonlySet<string>): string {
  if (isTextNode(node)) return node.value;
  if (isElement(node) && skipTags?.has(node.tagName.toLowerCase()) === true) return "";
  let text = "";
  for (const child of childrenOf(node)) text += textOf(child, skipTags);
  return text;
}
