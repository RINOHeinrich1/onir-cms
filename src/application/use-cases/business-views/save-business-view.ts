import type { BusinessViewRepository } from "@/application/ports/business-view-repository";

export async function confirmBusinessViewExecution(
  repo: BusinessViewRepository,
  input: Parameters<BusinessViewRepository["recordExecution"]>[0],
) {
  return repo.recordExecution(input);
}
