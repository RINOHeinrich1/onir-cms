export type FieldDefaultRepository = {
  nextAutoIncrement(
    organizationId: string,
    ficheCollecteId: string,
    fieldName: string,
  ): Promise<number>;
  recordAudit(input: {
    organizationId: string;
    ficheId: string;
    fieldName: string;
    policyKind: string;
    policyValue: unknown;
  }): Promise<void>;
};
