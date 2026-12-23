export type PortableView = {
  mode: "business_view";
  attachmentRef: string;
  contractVersion: number;
  contractHash: string;
  semanticHash: string;
  policyHash: string;
};

export type ViewScope = {
  organizationId: string;
  surface: "page" | "widget";
  contractKey: string;
};

export type ViewReader = {
  published(
    scope: ViewScope & { templateVersionId: string; linkId: string },
  ): Promise<Omit<PortableView, "attachmentRef"> | null>;
  matches(scope: ViewScope, attachmentId: string, expected: PortableView): Promise<boolean>;
};

export function samePolicy(a: Omit<PortableView, "attachmentRef">, b: PortableView) {
  return (
    a.contractVersion === b.contractVersion &&
    a.contractHash === b.contractHash &&
    a.semanticHash === b.semanticHash &&
    a.policyHash === b.policyHash
  );
}
