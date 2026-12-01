import type { PreviewDomSource } from "@/application/ports/preview-dom-source";
import type { EvidenceQuery, PreviewNodeEvidence } from "@/domain/preview-evidence";

const DEFAULT_MAX_NODES = 4000;
const DEFAULT_MAX_TEXT = 4000;
const MAX_ATTRIBUTE_LENGTH = 1000;

type BrowserPreviewOptions = {
  maxNodes?: number;
  maxTextLength?: number;
  maxDurationMs?: number;
};

function pathSegment(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (element.id !== "") return `${tag}#${element.id}`;
  const parent = element.parentElement;
  if (parent === null) return tag;
  const index = [...parent.children].indexOf(element);
  return `${tag}:nth-child(${index + 1})`;
}

function pathFor(element: Element): string {
  const segments: string[] = [];
  let current: Element | null = element;
  while (current !== null) {
    segments.unshift(pathSegment(current));
    const parent: Element | null = current.parentElement;
    if (parent !== null) {
      current = parent;
      continue;
    }
    const root = current.getRootNode();
    current =
      typeof ShadowRoot !== "undefined" &&
      typeof Element !== "undefined" &&
      root instanceof ShadowRoot &&
      root.host instanceof Element
        ? root.host
        : null;
  }
  return segments.join(" > ");
}

function safeAttributes(element: Element): Record<string, string> {
  const result: Record<string, string> = {};
  for (const attribute of [...element.attributes]) {
    if (
      attribute.name === "id" ||
      attribute.name === "class" ||
      attribute.name.startsWith("data-") ||
      attribute.name.startsWith("aria-") ||
      attribute.name === "role" ||
      attribute.name === "href" ||
      attribute.name === "src" ||
      attribute.name === "alt" ||
      attribute.name === "name" ||
      attribute.name === "type"
    ) {
      result[attribute.name] = attribute.value.slice(0, MAX_ATTRIBUTE_LENGTH);
    }
  }
  return result;
}

function styleValues(element: Element, query: EvidenceQuery): Record<string, string> {
  const names = Object.keys(query.styles);
  if (names.length === 0) return {};
  const view = element.ownerDocument.defaultView;
  if (view === null) return {};
  const computed = view.getComputedStyle(element);
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = computed.getPropertyValue(name);
    if (value !== "") result[name] = value;
  }
  return result;
}

function elementEvidence(
  element: Element,
  query: EvidenceQuery,
  maxTextLength: number,
): PreviewNodeEvidence {
  return {
    path: pathFor(element),
    tag: element.tagName.toLowerCase(),
    id: element.id === "" ? null : element.id,
    attributes: safeAttributes(element),
    text: (element.textContent ?? "").slice(0, maxTextLength),
    styles: styleValues(element, query),
    parentPath: element.parentElement === null ? null : pathFor(element.parentElement),
  };
}

function collectInRoot(
  root: ParentNode,
  query: EvidenceQuery,
  out: PreviewNodeEvidence[],
  options: Required<BrowserPreviewOptions>,
  startedAt: number,
): void {
  for (const element of root.querySelectorAll("*")) {
    if (out.length >= options.maxNodes || Date.now() - startedAt > options.maxDurationMs) {
      return;
    }
    out.push(elementEvidence(element, query, options.maxTextLength));
    if (element.shadowRoot !== null) {
      collectInRoot(element.shadowRoot, query, out, options, startedAt);
      if (out.length >= options.maxNodes) return;
    }
  }
}

export function createBrowserPreviewDomSource(
  document: Document,
  options: BrowserPreviewOptions = {},
): PreviewDomSource {
  const resolved: Required<BrowserPreviewOptions> = {
    maxNodes: options.maxNodes ?? DEFAULT_MAX_NODES,
    maxTextLength: options.maxTextLength ?? DEFAULT_MAX_TEXT,
    maxDurationMs: options.maxDurationMs ?? 1500,
  };
  return {
    collect(query) {
      const out: PreviewNodeEvidence[] = [];
      if (document.body !== null) {
        collectInRoot(document.body, query, out, resolved, Date.now());
      }
      return out;
    },
  };
}

export async function waitForPreviewDocument(
  iframe: HTMLIFrameElement,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Document> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const startedAt = Date.now();
  while (Date.now() - startedAt <= timeoutMs) {
    if (options.signal?.aborted === true) throw new Error("Attente annulée.");
    const document = iframe.contentDocument;
    if (document !== null && document.body !== null) return document;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Document de prévisualisation indisponible.");
}
