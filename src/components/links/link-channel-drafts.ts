import { type ChatLinkSurface, channelsForLink } from "@/domain/entities/chat";
import type { ChannelDrafts } from "./LinkChannelsFields";

/** Reconstruit les brouillons de canaux depuis un lien (même logique que l’édition). */
export function channelDraftsFromLink(link: Parameters<typeof channelsForLink>[0]): ChannelDrafts {
  const channels = channelsForLink(link);
  const draft = (channel: ChatLinkSurface) => {
    const value = channels[channel];
    return {
      enabled: value.enabled,
      identificationMode: value.identificationMode,
      confidentialiteId: value.confidentialiteId ?? "",
      visualTemplate:
        value.visualTemplateId === null
          ? ""
          : `${value.visualTemplateId}@${value.visualTemplateVersion ?? ""}`,
      params: { ...value.visualTemplateParams },
      widgetPosition: value.widgetConfig.position ?? "bottom-right",
    };
  };
  return { page: draft("page"), widget: draft("widget") };
}
