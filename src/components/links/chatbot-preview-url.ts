export const DEFAULT_CHATBOT_PREVIEW = "/chatbot-default.webp";

type PreviewLink = {
  visualTemplateId: string | null;
  visualTemplateVersion: string | null;
};

/** URL de l'aperçu du template, ou visuel standard du chatbot. */
export function chatbotTemplatePreviewUrl(link: PreviewLink): string {
  if (link.visualTemplateId === null || link.visualTemplateVersion === null) {
    return DEFAULT_CHATBOT_PREVIEW;
  }
  return `/api/template-assets/${encodeURIComponent(link.visualTemplateId)}/${encodeURIComponent(link.visualTemplateVersion)}/preview.png`;
}
