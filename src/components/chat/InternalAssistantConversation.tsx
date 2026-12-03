"use client";

import { useEffect, useState } from "react";
import { TemplateHost } from "@/components/templates/TemplateHost";
import { TemplateLoader } from "@/components/templates/TemplateLoader";
import type { TemplateContextPayload, TemplateSpec } from "@/domain/template-contract";
import { ChatWindow } from "./ChatWindow";
import type { ChatMessageDto } from "./types";

/**
 * Le template visuel impose sa propre hauteur plein écran. Sur mobile, dans le
 * backoffice, cela pousse le composer sous la ligne de flottaison : on garde
 * donc ChatWindow pour ce viewport.
 */
export function InternalAssistantConversation({
  conversationId,
  initialMessages,
  template,
  templateContext,
  readOnly,
}: {
  conversationId: string;
  initialMessages: ChatMessageDto[];
  template: TemplateSpec | null;
  templateContext: TemplateContextPayload | null;
  readOnly: boolean;
}) {
  const [mobile, setMobile] = useState<boolean | null>(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 720px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  if (mobile === null) {
    return <div className="hint">Chargement de l’assistant…</div>;
  }

  if (mobile || template === null || templateContext === null) {
    return (
      <ChatWindow
        conversationId={conversationId}
        initialMessages={initialMessages}
        readOnly={readOnly}
      />
    );
  }

  return (
    <>
      <TemplateLoader />
      <TemplateHost
        token=""
        template={template}
        baseContext={templateContext}
        conversationId={conversationId}
        initialMessages={templateContext.state.messages}
      />
    </>
  );
}
