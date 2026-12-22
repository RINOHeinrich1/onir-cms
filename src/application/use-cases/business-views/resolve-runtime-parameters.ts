import {
  type RuntimeParameterResolutionInput,
  type RuntimeParameterResolutionResult,
  resolveRuntimeParameters,
} from "@/domain/business-views/runtime-parameters";

export function resolveBusinessViewRuntimeParameters(
  input: RuntimeParameterResolutionInput,
): RuntimeParameterResolutionResult {
  return resolveRuntimeParameters(input);
}
