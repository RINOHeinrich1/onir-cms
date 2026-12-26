"use client";

import { useRouter } from "next/navigation";
import { ChatbotCreateForm } from "./ChatbotCreateForm";
import type { ProjectOrientation } from "./project-orientation";
import type { ChatbotDraftRow, ChatbotFormOptions } from "./types";

/** Page dédiée création / reprise : même wizard que la modale, en pleine page. */
export function ChatbotCreatePage({
  options,
  draft = null,
  initialOrientation = null,
}: {
  options: ChatbotFormOptions;
  draft?: ChatbotDraftRow | null;
  initialOrientation?: ProjectOrientation | null;
}) {
  const router = useRouter();
  const goBack = (): void => {
    router.push("/liens");
    router.refresh();
  };

  return (
    <section className="chatbot-config-page">
      <ChatbotCreateForm
        key={draft?.id ?? `nouveau:${initialOrientation ?? "libre"}`}
        appUsers={options.appUsers}
        confidentialites={options.confidentialites}
        visualTemplates={options.visualTemplates}
        aiProviders={options.aiProviders}
        canAssignAi={options.canAssignAi}
        initialDraft={draft?.state ?? null}
        initialOrientation={initialOrientation}
        draftId={draft?.id ?? null}
        onCreated={() => {
          router.push("/liens");
          router.refresh();
        }}
        onCancel={goBack}
      />
    </section>
  );
}
