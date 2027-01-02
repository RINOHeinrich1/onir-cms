"use client";

import { useRouter } from "next/navigation";
import { ChatbotEditForm } from "./ChatbotEditForm";
import type { ChatbotFormOptions, ChatLinkRow } from "./types";

/** Page dédiée modification : même wizard que la création, en pleine page. */
export function ChatbotEditPage({
  link,
  options,
  initialStep = 0,
}: {
  link: ChatLinkRow;
  options: ChatbotFormOptions;
  initialStep?: number;
}) {
  const router = useRouter();
  const goBack = (): void => {
    router.push("/liens");
    router.refresh();
  };

  const orientationLabel =
    link.projectOrientation === "website"
      ? "Site web dynamique"
      : link.projectOrientation === "assistant"
        ? "Assistant IA"
        : link.projectOrientation === "business-monitoring"
          ? "Suivi de l’activité (observabilité)"
          : null;

  return (
    <section className="chatbot-config-page">
      {orientationLabel === null ? null : (
        <p className="chatbot-page-eyebrow" data-project-orientation={link.projectOrientation}>
          {orientationLabel}
        </p>
      )}
      <ChatbotEditForm
        link={link}
        confidentialites={options.confidentialites}
        visualTemplates={options.visualTemplates}
        aiProviders={options.aiProviders}
        canAssignAi={options.canAssignAi}
        initialStep={initialStep}
        onSaved={() => {
          // Navigation document complète : les canaux viennent d'être modifiés
          // et la liste doit relire l'état serveur (libellé du menu inclus).
          window.location.assign("/liens");
        }}
        onCancel={goBack}
      />
    </section>
  );
}
