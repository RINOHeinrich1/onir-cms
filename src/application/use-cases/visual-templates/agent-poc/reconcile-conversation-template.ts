import type { TemplateEditorManifest } from "@/domain/template-editor";
import {
  validateTemplateEditorCollectionValues,
  validateTemplateEditorStructureValues,
} from "@/domain/template-editor";
import {
  mergeTemplateParams,
  type TemplateParamSchema,
  type TemplateParamValues,
  validateTemplateParamValues,
} from "@/domain/template-params";
import { hashAgentState } from "./agent-observation";
import type { AgentPocSessionState } from "./agent-session";

export function isConversationCompatible(
  values: TemplateParamValues,
  schema: TemplateParamSchema[],
  editor: TemplateEditorManifest,
): boolean {
  if (schema.some((param) => !(param.key in values))) return false;
  if (validateTemplateParamValues(schema, values).length > 0) return false;
  if (editor.version === 2) {
    if (validateTemplateEditorCollectionValues(editor, values).length > 0) return false;
    if (validateTemplateEditorStructureValues(editor, values).length > 0) return false;
  }
  return true;
}

export function reconcileConversationTemplate(
  state: AgentPocSessionState,
  context: {
    schema: TemplateParamSchema[];
    editor: TemplateEditorManifest;
  },
): { state: AgentPocSessionState; reconciled: boolean } {
  const conversation = state.conversation;
  if (isConversationCompatible(conversation.acceptedValues, context.schema, context.editor)) {
    return { state, reconciled: false };
  }
  const values = mergeTemplateParams(
    context.schema,
    context.schema,
    conversation.acceptedValues,
  ).values;
  const stateHash = hashAgentState(values);
  const now = new Date().toISOString();
  const revisionId = `reconciliation-${Date.now()}`;
  return {
    reconciled: true,
    state: {
      ...state,
      stateVersion: state.stateVersion + 1,
      conversation: {
        ...conversation,
        acceptedValues: values,
        acceptedHash: stateHash,
        currentRevisionId: revisionId,
        revisions: [
          {
            id: revisionId,
            label: "Réconciliation avec le template courant",
            createdAt: now,
            values,
            stateHash,
          },
        ],
      },
    },
  };
}
