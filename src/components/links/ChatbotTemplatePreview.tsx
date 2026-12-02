"use client";

import Image from "next/image";
import { type ReactNode, useState } from "react";
import { DEFAULT_CHATBOT_PREVIEW } from "./chatbot-preview-url";

/** Aperçu du template visuel d'un chatbot, avec repli sur le visuel standard. */
export function ChatbotTemplatePreview({
  url,
  name,
  fallback,
}: {
  url: string;
  name: string;
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="chatbot-card-preview chatbot-card-preview--fallback">
        {fallback ?? (
          <Image
            src={DEFAULT_CHATBOT_PREVIEW}
            alt=""
            fill
            unoptimized
            sizes="(max-width: 56rem) 100vw, 360px"
          />
        )}
      </div>
    );
  }
  return (
    <div className="chatbot-card-preview">
      <Image
        src={url}
        alt={`Aperçu du template ${name}`}
        fill
        unoptimized
        sizes="(max-width: 56rem) 100vw, 360px"
        onError={() => setFailed(true)}
      />
    </div>
  );
}
