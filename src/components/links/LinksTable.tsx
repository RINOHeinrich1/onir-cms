"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  pruneSelection,
  selectionState,
  toggleVisibleSelection,
} from "@/components/connaissances/connaissance-selection";
import { confirmDialog } from "@/components/ui/confirm";
import {
  creatorOptions,
  hasUnassignedCreator,
  matchesCreator,
  NO_CREATOR,
} from "@/components/ui/creator-options";
import { FilterMenu, type FilterMenuSection } from "@/components/ui/FilterMenu";
import { Pagination } from "@/components/ui/Pagination";
import { RoundCheckbox } from "@/components/ui/RoundCheckbox";
import { SearchInput } from "@/components/ui/SearchInput";
import { useToast, useToastOnMessage } from "@/components/ui/ToastProvider";
import { usePagination } from "@/components/ui/use-pagination";
import { channelsForLink, chatLinkBlockReason } from "@/domain/entities/chat";
import { resolveActionMenuPlacement } from "./action-menu-placement";
import { assistantOpeningFor } from "./assistant-opening";
import { ChatbotAnalysisModal } from "./ChatbotAnalysisModal";
import { ChatbotTemplatePreview } from "./ChatbotTemplatePreview";
import { chatbotTemplatePreviewUrl } from "./chatbot-preview-url";
import { CHATBOT_STEPS } from "./chatbot-steps";
import { NewProjectChoiceModal } from "./NewProjectChoiceModal";
import { orientedDraftProgress } from "./project-creation-flow";
import { projectCreationHref } from "./project-orientation";
import type { AiProviderOption, ChatbotDraftRow, ChatLinkRow } from "./types";
import { WidgetCodeModal } from "./WidgetCodeModal";

/** Lien vers la liste filtrée sur le libellé du chatbot. */
function chatbotContentHref(path: "/conversations", label: string): string {
  const params = new URLSearchParams();
  params.set("lien", label);
  params.set("grouper", "0");
  return `${path}?${params.toString()}`;
}

function previewHrefFor(link: ChatLinkRow): string {
  const channels = channelsForLink(link);
  const previewSurface = channels.page.enabled || !channels.widget.enabled ? "page" : "widget";
  return previewSurface === "widget" && link.url !== null
    ? `${link.url.replace("/l/", "/embed/")}/preview`
    : `/liens/${link.id}/apercu?embed=1&surface=${previewSurface}`;
}

function displaySettingsHrefFor(link: ChatLinkRow): string {
  const channels = channelsForLink(link);
  const previewSurface = channels.page.enabled || !channels.widget.enabled ? "page" : "widget";
  return `/liens/${link.id}/apercu?surface=${previewSurface}`;
}

function dataHrefFor(link: ChatLinkRow): string {
  return `/donnees?lien=${encodeURIComponent(link.id)}`;
}

function usersHrefFor(link: ChatLinkRow): string {
  const params = new URLSearchParams();
  params.set("grouper", "0");
  params.set("origine", `lien:${link.label}`);
  return `/utilisateurs?${params.toString()}`;
}

type ChatbotSection = "all" | "active" | "drafts";
type ChatbotTone = "success" | "warn" | "muted";

function isExpired(link: ChatLinkRow, nowIso: string): boolean {
  return (
    link.expiresAt !== null && new Date(link.expiresAt).getTime() <= new Date(nowIso).getTime()
  );
}

function linkStatus(link: ChatLinkRow, nowIso: string): { label: string; tone: ChatbotTone } {
  // Active/inactive is the primary business state. Expiration and quota blocks
  // remain independent controls and are shown in the details/edit screens.
  if (!link.actif) return { label: "Inactif", tone: "muted" };
  if (isExpired(link, nowIso)) return { label: "Expiré", tone: "warn" };
  if (chatLinkBlockReason(link) !== null) return { label: "Bloqué", tone: "warn" };
  return { label: "Actif", tone: "success" };
}

function projectOrientationLabel(value: ChatLinkRow["projectOrientation"]): string | null {
  if (value === "website") return "Site web dynamique";
  if (value === "assistant") return "Assistant IA";
  if (value === "business-monitoring") return "Suivi de l’activité";
  return null;
}

function linkSurfaceSummary(link: ChatLinkRow): string {
  const channels = channelsForLink(link);
  if (channels.page.enabled && channels.page.identificationMode === "internal")
    return channels.widget.enabled ? "Espace interne + widget" : "Espace interne";
  if (channels.page.enabled && channels.widget.enabled) return "Page publique + widget";
  if (channels.page.enabled) return "Page publique";
  if (channels.widget.enabled) return "Widget intégrable";
  return "Aucune surface active";
}

function formatVisits(count: number): string {
  if (count < 1_000) return String(count);
  const thousands = count / 1_000;
  return `${thousands.toFixed(thousands >= 10 ? 0 : 1).replace(".0", "")}k`;
}

function draftStep(draft: ChatbotDraftRow): { current: number; total: number } {
  const oriented = orientedDraftProgress(draft.state);
  if (oriented !== null) return oriented;
  const rawStep = draft.state.step;
  const stepIndex = typeof rawStep === "number" ? Math.trunc(rawStep) : 0;
  return {
    current: Math.min(CHATBOT_STEPS.length, Math.max(1, stepIndex + 1)),
    total: CHATBOT_STEPS.length,
  };
}

function ProjectIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <path d="M8 13h8M8 16h5" />
    </svg>
  );
}

type MenuIconName =
  | "ai"
  | "data"
  | "display"
  | "users"
  | "identification"
  | "privacy"
  | "conversations"
  | "analytics"
  | "external"
  | "copy"
  | "code"
  | "generate"
  | "deploy"
  | "export"
  | "power"
  | "trash";

function MenuEntryIcon({ name }: { name: MenuIconName }) {
  const paths: Record<MenuIconName, ReactNode> = {
    ai: (
      <>
        <path d="M12 3v3m0 12v3M4.2 7.5l2.6 1.5m10.4 6 2.6 1.5M4.2 16.5l2.6-1.5m10.4-6 2.6-1.5" />
        <circle cx="12" cy="12" r="3.5" />
      </>
    ),
    data: (
      <>
        <ellipse cx="12" cy="5" rx="7" ry="3" />
        <path d="M5 5v7c0 1.7 3.1 3 7 3s7-1.3 7-3V5M5 12v7c0 1.7 3.1 3 7 3s7-1.3 7-3v-7" />
      </>
    ),
    display: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8m-4-4v4" />
      </>
    ),
    users: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3.5 19c.7-3 2.8-4.5 5.5-4.5s4.8 1.5 5.5 4.5" />
        <path d="M16 5.5a3 3 0 0 1 0 5.8M17 14.7c2 .6 3.2 2 3.7 4.3" />
      </>
    ),
    identification: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="8.5" cy="11" r="2" />
        <path d="M5.5 16c.4-1.4 1.4-2 3-2s2.6.6 3 2M14 10h4m-4 3h3" />
      </>
    ),
    privacy: (
      <>
        <path d="M12 3 5 6v5c0 4.2 2.8 7.7 7 10 4.2-2.3 7-5.8 7-10V6l-7-3Z" />
        <path d="m9.2 12 2 2 3.8-4" />
      </>
    ),
    conversations: (
      <>
        <path d="M4 5h16v11H8l-4 4V5Z" />
        <path d="M8 9h8m-8 3h5" />
      </>
    ),
    analytics: (
      <>
        <path d="M4 20V10m5 10V4m5 16v-7m5 7V7" />
      </>
    ),
    external: (
      <>
        <path d="M14 4h6v6M20 4l-9 9M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" />
      </>
    ),
    copy: (
      <>
        <path d="M9 9h10v11H9V9Z" />
        <path d="M5 15H4V4h10v1" />
      </>
    ),
    code: (
      <>
        <path d="m8 9-3 3 3 3M16 9l3 3-3 3M14 5l-4 14" />
      </>
    ),
    generate: (
      <>
        <path d="M12 5v14M5 12h14" />
      </>
    ),
    deploy: (
      <>
        <path d="M12 16V4m0 0-4 4m4-4 4 4M5 20h14" />
      </>
    ),
    export: (
      <>
        <path d="M12 4v12m0 0-4-4m4 4 4-4M5 20h14" />
      </>
    ),
    power: (
      <>
        <path d="M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0" />
      </>
    ),
    trash: (
      <>
        <path d="M4 7h16M9 7V4h6v3m-8 0 1 14h8l1-14M10 11v6m4-6v6" />
      </>
    ),
  };
  return (
    <svg
      className="action-menu-entry-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function placeActionMenu(details: HTMLDetailsElement): void {
  const summary = details.querySelector<HTMLElement>(":scope > summary");
  const panel = details.querySelector<HTMLElement>(".action-menu-panel");
  if (summary === null || panel === null) return;

  panel.style.removeProperty("--action-menu-max-height");
  const rect = summary.getBoundingClientRect();
  const { placement } = resolveActionMenuPlacement({
    top: rect.top,
    bottom: rect.bottom,
    panelHeight: panel.scrollHeight,
    viewportHeight: window.innerHeight,
  });
  const available =
    placement === "top"
      ? Math.max(0, rect.top - 12)
      : Math.max(0, window.innerHeight - rect.bottom - 12);
  const maxDesktopHeight = Math.min(512, available);

  details.dataset.placement = placement;
  panel.style.setProperty("--action-menu-max-height", `${maxDesktopHeight}px`);
}

/** Table des liens de chat : création, URL copiable, édition, suppression (US-LIENS-001). */
export function LinksTable({
  canCreate,
  canUpdate,
  canRevoke,
  canImport = false,
  canExport = false,
  canListAiProviders,
  canUseChat,
  canViewConversations,
  canViewData,
  canViewUsers,
  initialLinks,
  initialDrafts,
  initialOrientationFilter = null,
  aiProviders,
  nowIso,
}: {
  canCreate: boolean;
  canUpdate: boolean;
  canRevoke: boolean;
  canImport?: boolean;
  canExport?: boolean;
  canListAiProviders: boolean;
  canUseChat: boolean;
  canViewConversations: boolean;
  canViewData: boolean;
  canViewUsers: boolean;
  initialLinks: ChatLinkRow[];
  initialDrafts: ChatbotDraftRow[];
  initialOrientationFilter?: string | null;
  aiProviders: AiProviderOption[];
  /** Instant de référence (calcul serveur) → rendu identique SSR/client. */
  nowIso: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [links, setLinks] = useState<ChatLinkRow[]>(initialLinks);
  const [drafts, setDrafts] = useState<ChatbotDraftRow[]>(initialDrafts);

  useEffect(() => {
    setDrafts(initialDrafts);
    const ids = new Set(initialDrafts.map((draft) => draft.id));
    setSelectedDraftIds((current) => current.filter((id) => ids.has(id)));
  }, [initialDrafts]);

  useEffect(() => {
    const closeMenus = (): void => {
      document
        .querySelectorAll<HTMLDetailsElement>("details.action-menu[open]")
        .forEach((details) => {
          details.open = false;
        });
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      document
        .querySelectorAll<HTMLDetailsElement>("details.action-menu[open]")
        .forEach((details) => {
          if (!details.contains(event.target as Node)) details.open = false;
        });
    };
    const onClick = (event: MouseEvent): void => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(".action-menu-panel button, .action-menu-panel a") !== null) {
        closeMenus();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeMenus();
    };
    const repositionOpenMenus = (): void => {
      document
        .querySelectorAll<HTMLDetailsElement>("details.action-menu[open]")
        .forEach(placeActionMenu);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", repositionOpenMenus);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", repositionOpenMenus);
    };
  }, []);
  const [widgetCode, setWidgetCode] = useState<{
    snippet: string;
    embedUrl: string;
  } | null>(null);
  const [loadingWidgetId, setLoadingWidgetId] = useState<string | null>(null);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [detailsLinkId, setDetailsLinkId] = useState<string | null>(null);
  const [menuGroups, setMenuGroups] = useState({
    configuration: true,
    suivi: true,
    actions: true,
  });
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("onir:links:menu-groups:v1");
      if (raw === null) return;
      const parsed = JSON.parse(raw) as Partial<
        Record<"configuration" | "suivi" | "actions", boolean>
      >;
      setMenuGroups({
        configuration: parsed.configuration !== false,
        suivi: parsed.suivi !== false,
        actions: parsed.actions !== false,
      });
    } catch {
      // Valeur locale illisible : on garde l'état par défaut ouvert.
    }
  }, []);
  const updateMenuGroup = (group: "configuration" | "suivi" | "actions", open: boolean): void => {
    setMenuGroups((current) => {
      const next = { ...current, [group]: open };
      try {
        window.localStorage.setItem("onir:links:menu-groups:v1", JSON.stringify(next));
      } catch {
        // Stockage indisponible : l'état reste en mémoire.
      }
      return next;
    });
  };
  const [activationPendingId, setActivationPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useToastOnMessage(error);
  const [creatorFilter, setCreatorFilter] = useState<string[]>([]);
  const [orientationFilter, setOrientationFilter] = useState<string>(
    initialOrientationFilter ?? "",
  );
  const [search, setSearch] = useState("");
  const [section, setSection] = useState<ChatbotSection>("all");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkPending, setBulkPending] = useState(false);
  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([]);
  const [draftBulkPending, setDraftBulkPending] = useState(false);
  const deletionSelectionActive = canRevoke && selectionMode;
  const creators = creatorOptions([...links, ...drafts]);
  const showUnassigned = hasUnassignedCreator([...links, ...drafts]);
  const query = search.trim().toLocaleLowerCase("fr");
  const matchesSearch = (values: readonly (string | null)[]): boolean =>
    query === "" || values.join(" ").toLocaleLowerCase("fr").includes(query);
  const filteredLinks = links.filter((link) => {
    if (!matchesCreator(link, creatorFilter)) return false;
    if (
      orientationFilter !== "" &&
      (orientationFilter === "unclassified"
        ? link.projectOrientation != null
        : link.projectOrientation !== orientationFilter)
    ) {
      return false;
    }
    const provider = aiProviders.find((entry) => entry.id === link.aiProviderId)?.label ?? "";
    return matchesSearch([
      link.label,
      link.url,
      link.aiModel,
      provider,
      link.createdByLabel,
      linkSurfaceSummary(link),
    ]);
  });
  const filteredDrafts = drafts.filter((draft) => {
    if (!matchesCreator(draft, creatorFilter)) return false;
    return matchesSearch([draft.label, draft.createdByLabel]);
  });
  const activeLinks = filteredLinks.filter((link) => linkStatus(link, nowIso).tone === "success");
  const visibleLinks = section === "active" ? activeLinks : section === "all" ? filteredLinks : [];
  const visibleIds = visibleLinks.map((link) => link.id);
  const visibleSelection = selectionState(selectedIds, visibleIds);
  const pagination = usePagination(
    visibleLinks,
    9,
    `${section}|${search}|${creatorFilter.join(",")}`,
  );
  const visibleDrafts =
    section === "drafts" || (section === "all" && pagination.page === 1) ? filteredDrafts : [];
  const activeCount = links.filter((link) => linkStatus(link, nowIso).tone === "success").length;
  const allCount = links.length + drafts.length;
  const creatorFilterOptions = [
    ...creators.map((creator) => ({ value: creator.id, label: creator.label })),
    ...(showUnassigned ? [{ value: NO_CREATOR, label: "Non renseigné" }] : []),
  ];
  const changeSection = (next: ChatbotSection): void => {
    setSection(next);
    setSelectedIds([]);
    setSelectedDraftIds([]);
  };
  const toggleSelectionMode = (): void => {
    if (!canRevoke) return;
    setSelectionMode((current) => {
      if (current) {
        setSelectedIds([]);
        setSelectedDraftIds([]);
      }
      return !current;
    });
  };

  const refresh = async (): Promise<void> => {
    try {
      const response = await fetch("/api/links", { cache: "no-store" });
      if (response.ok) {
        const json = (await response.json()) as { links: ChatLinkRow[] };
        setLinks(json.links);
        setSelectedIds((current) =>
          pruneSelection(
            current,
            json.links.map((link) => link.id),
          ),
        );
      }
    } catch {
      setError("Impossible de recharger la liste");
    }
    router.refresh();
  };

  const toggleActivation = async (link: ChatLinkRow): Promise<void> => {
    if (activationPendingId !== null) return;
    setActivationPendingId(link.id);
    setError(null);
    try {
      const response = await fetch(`/api/links/${encodeURIComponent(link.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actif: !link.actif }),
      });
      if (!response.ok) {
        setError(link.actif ? "Désactivation impossible." : "Activation impossible.");
        return;
      }
      await refresh();
    } catch {
      setError("Erreur réseau pendant le changement d’état.");
    } finally {
      setActivationPendingId(null);
    }
  };

  const visibleDraftIds = visibleDrafts.map((draft) => draft.id);
  const draftSelection = selectionState(selectedDraftIds, visibleDraftIds);
  const selectableIds = section === "drafts" ? visibleDraftIds : visibleIds;
  const selectableState = section === "drafts" ? draftSelection : visibleSelection;

  const toggleDrafts = (): void => {
    setSelectedDraftIds((current) => toggleVisibleSelection(current, visibleDraftIds));
  };
  const toggleSelectable = (): void => {
    if (section === "drafts") {
      toggleDrafts();
      return;
    }
    setSelectedIds((current) => toggleVisibleSelection(current, visibleIds));
  };

  const removeSelectedDrafts = async (): Promise<void> => {
    if (selectedDraftIds.length === 0 || draftBulkPending) return;
    const ids = [...selectedDraftIds];
    setError(null);
    if (
      !(await confirmDialog(
        `Supprimer ${ids.length} brouillon${ids.length > 1 ? "s" : ""} et leurs photos temporaires ?`,
        { title: "Supprimer la sélection", confirmLabel: "Supprimer", danger: true },
      ))
    ) {
      return;
    }

    setDraftBulkPending(true);
    const failed: string[] = [];
    try {
      for (const id of ids) {
        const response = await fetch(`/api/chatbot-drafts/${id}`, { method: "DELETE" });
        if (!response.ok) failed.push(id);
      }
      const failedSet = new Set(failed);
      setDrafts((previous) => previous.filter((draft) => failedSet.has(draft.id)));
      setSelectedDraftIds(failed);
      if (failed.length > 0) {
        setError("Certains brouillons n’ont pas pu être supprimés.");
      }
      router.refresh();
    } catch {
      setError("Erreur réseau pendant la suppression des brouillons");
    } finally {
      setDraftBulkPending(false);
    }
  };

  const removeDraft = async (draft: ChatbotDraftRow): Promise<void> => {
    setError(null);
    if (!(await confirmDialog("Supprimer ce brouillon et ses photos temporaires ?"))) return;
    try {
      const response = await fetch(`/api/chatbot-drafts/${draft.id}`, { method: "DELETE" });
      if (!response.ok) {
        const json = (await response.json()) as { error?: string };
        setError(json.error ?? "Suppression du brouillon impossible");
        return;
      }
      setDrafts((previous) => previous.filter((entry) => entry.id !== draft.id));
      setSelectedDraftIds((current) => current.filter((id) => id !== draft.id));
      router.refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  const openWidgetCode = async (link: ChatLinkRow): Promise<void> => {
    setError(null);
    setLoadingWidgetId(link.id);
    try {
      const response = await fetch(`/api/links/${link.id}/widget-code`, { cache: "no-store" });
      const json = (await response.json()) as {
        snippet?: string;
        embedUrl?: string;
        error?: string;
      };
      if (!response.ok || json.snippet === undefined || json.embedUrl === undefined) {
        setError(json.error ?? "Code widget indisponible");
        return;
      }
      setWidgetCode({ snippet: json.snippet, embedUrl: json.embedUrl });
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setLoadingWidgetId(null);
    }
  };

  const remove = async (link: ChatLinkRow): Promise<void> => {
    setError(null);
    if (!(await confirmDialog("Supprimer ce projet et ses conversations ?"))) return;
    try {
      const response = await fetch(`/api/links/${link.id}`, { method: "DELETE" });
      if (!response.ok) {
        const json = (await response.json()) as { error?: string };
        setError(json.error ?? "Suppression impossible");
        return;
      }
      setSelectedIds((current) => current.filter((id) => id !== link.id));
      toast.success("Projet supprimé.");
      await refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    }
  };

  const removeSelection = async (): Promise<void> => {
    if (selectedIds.length === 0 || bulkPending) return;
    const ids = [...selectedIds];
    setError(null);
    if (
      !(await confirmDialog(
        `Supprimer ${ids.length} projet(s) et toutes leurs conversations ? Cette action est irréversible.`,
        {
          title: "Supprimer la sélection",
          confirmLabel: "Supprimer",
          danger: true,
        },
      ))
    ) {
      return;
    }

    setBulkPending(true);
    try {
      const response = await fetch("/api/links", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const json = (await response.json()) as {
        error?: string;
        deleted?: number;
        missing?: number;
      };
      if (!response.ok) {
        setError(json.error ?? "Suppression impossible");
        return;
      }

      const deleted = json.deleted ?? 0;
      setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
      await refresh();

      if (deleted === 0) {
        setError("Aucun projet supprimé");
        return;
      }
      if ((json.missing ?? 0) > 0) {
        toast.warning(
          `${deleted} projet(s) supprimé(s), ${json.missing} introuvable${(json.missing ?? 0) > 1 ? "s" : ""}.`,
        );
        return;
      }
      toast.success(`${deleted} projet(s) supprimé(s).`);
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setBulkPending(false);
    }
  };

  /** Copie l'URL complète dans le presse-papiers. */
  const doCopy = async (link: ChatLinkRow): Promise<void> => {
    if (link.url === null) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success("Lien copié.");
    } catch {
      setError("Copie impossible, sélectionnez l'URL manuellement");
    }
  };

  /** Ligne legacy sans URL : génère (une fois) puis recharge la liste. */
  const doRegenerate = async (link: ChatLinkRow): Promise<void> => {
    setError(null);
    setGeneratingId(link.id);
    try {
      const response = await fetch(`/api/links/${link.id}/copy`, { method: "POST" });
      if (!response.ok) {
        const json = (await response.json()) as { error?: string };
        setError(json.error ?? "Génération impossible");
        return;
      }
      await refresh();
    } catch {
      setError("Erreur réseau, veuillez réessayer");
    } finally {
      setGeneratingId(null);
    }
  };

  return (
    <div className={`links-admin${deletionSelectionActive ? " is-selecting" : ""}`}>
      {error !== null ? <p className="alert error">{error}</p> : null}

      <header className="projects-header">
        <h1>Mes projets</h1>
        <div className="projects-header-actions">
          {canImport ? (
            <a className="btn ghost" href="/liens/importer">
              Importer un projet
            </a>
          ) : null}
          {canCreate ? (
            <button
              type="button"
              className="btn projects-create"
              aria-haspopup="dialog"
              onClick={() => setNewProjectOpen(true)}
            >
              <span aria-hidden="true">+</span> Nouveau projet
            </button>
          ) : null}
        </div>
      </header>

      <div className="list-filters links-toolbar">
        <SearchInput
          value={search}
          onChange={(value) => {
            setSearch(value);
            setSelectedIds([]);
            setSelectedDraftIds([]);
          }}
          placeholder="Rechercher un projet…"
          label="Rechercher un projet"
        />
        <FilterMenu
          label="Filtres"
          sections={
            [
              {
                id: "createur",
                label: "Créateur",
                options: creatorFilterOptions,
                value: creatorFilter,
              },
              {
                id: "orientation",
                label: "Type de projet",
                options: [
                  { value: "website", label: "Site web dynamique" },
                  { value: "assistant", label: "Assistant IA" },
                  { value: "business-monitoring", label: "Suivi de l’activité (observabilité)" },
                  { value: "unclassified", label: "Non classés" },
                ],
                value: orientationFilter === "" ? [] : [orientationFilter],
              },
            ] satisfies FilterMenuSection[]
          }
          onApply={(values) => {
            setCreatorFilter(values.createur ?? []);
            const nextOrientation = values.orientation?.[0] ?? "";
            setOrientationFilter(nextOrientation);
            setSelectedIds([]);
            setSelectedDraftIds([]);
            const params = new URLSearchParams();
            if (nextOrientation !== "") params.set("orientation", nextOrientation);
            const queryString = params.toString();
            router.push(queryString === "" ? "/liens" : `/liens?${queryString}`);
            router.refresh();
          }}
        />
        {canRevoke ? (
          <button
            type="button"
            className="btn ghost small links-select-toggle"
            aria-pressed={selectionMode}
            onClick={toggleSelectionMode}
          >
            {selectionMode ? "Terminer" : "Sélectionner"}
          </button>
        ) : null}
      </div>

      <div className="chatbot-tabs" role="tablist" aria-label="Filtrer les projets">
        {(
          [
            { id: "all", label: "Tous", count: allCount },
            { id: "active", label: "Actifs", count: activeCount },
            { id: "drafts", label: "Brouillons", count: drafts.length },
          ] satisfies { id: ChatbotSection; label: string; count: number }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            className={`chatbot-tab${section === tab.id ? " is-active" : ""}`}
            onClick={() => changeSection(tab.id)}
          >
            <span className={`chatbot-tab-icon is-${tab.id}`} aria-hidden="true" />
            <span>{tab.label}</span>
            <span className="chatbot-tab-count">({tab.count})</span>
          </button>
        ))}
      </div>

      {deletionSelectionActive ? (
        <div className="links-selection-toolbar">
          <RoundCheckbox
            checked={selectableState === "all"}
            indeterminate={selectableState === "partial"}
            disabled={selectableIds.length === 0}
            onChange={toggleSelectable}
            ariaLabel={selectableState === "all" ? "Tout désélectionner" : "Tout sélectionner"}
          >
            {selectableState === "all" ? "Tout désélectionner" : "Tout sélectionner"}
            <span className="connaissance-select-count">({selectableIds.length})</span>
          </RoundCheckbox>
          <span className="hint">Sélectionnez les projets à supprimer.</span>
        </div>
      ) : null}

      {canRevoke && selectedIds.length > 0 ? (
        <div className="links-bulk-bar" role="status">
          <strong>{selectedIds.length} projet(s) sélectionné(s)</strong>
          <button
            type="button"
            className="btn danger small"
            disabled={bulkPending}
            onClick={() => void removeSelection()}
          >
            {bulkPending ? "Suppression…" : "Supprimer la sélection"}
          </button>
        </div>
      ) : null}

      {canRevoke && selectedDraftIds.length > 0 ? (
        <div className="links-bulk-bar" role="status">
          <strong>
            {selectedDraftIds.length} brouillon{selectedDraftIds.length > 1 ? "s" : ""} sélectionné
            {selectedDraftIds.length > 1 ? "s" : ""}
          </strong>
          <button
            type="button"
            className="btn danger small"
            disabled={draftBulkPending}
            onClick={() => void removeSelectedDrafts()}
          >
            {draftBulkPending ? "Suppression…" : "Supprimer la sélection"}
          </button>
        </div>
      ) : null}

      <div
        className={`chatbot-grid chatbot-grid--links${deletionSelectionActive ? " is-selecting" : ""}`}
      >
        {pagination.pageItems.map((link) => {
          const displaySettingsHref = displaySettingsHrefFor(link);
          const previewUrl = chatbotTemplatePreviewUrl(link);
          const channels = channelsForLink(link);
          const widgetEnabled = channels.widget.enabled;
          const opening = assistantOpeningFor(link);
          const destination =
            opening.availability.state === "available" ? opening.availability.href : null;
          const canOpenProject =
            destination !== null && (opening.nature === "public" || canUseChat);
          const canRegenerate =
            canCreate &&
            opening.nature === "public" &&
            opening.availability.state === "missing-url";
          const showActions =
            canOpenProject ||
            link.url !== null ||
            widgetEnabled ||
            canRegenerate ||
            canUpdate ||
            canExport ||
            canRevoke;
          const status = linkStatus(link, nowIso);
          const label = link.label === "" ? "Projet sans nom" : link.label;
          return (
            <article
              className={`chatbot-card chatbot-card--links${selectedIds.includes(link.id) ? " is-selected" : ""}`}
              key={link.id}
            >
              <div className="chatbot-card-media">
                <ChatbotTemplatePreview
                  url={previewUrl}
                  name={label}
                  fallback={
                    <span className="chatbot-card-fallback">
                      <ProjectIcon />
                    </span>
                  }
                />
                {deletionSelectionActive ? (
                  <RoundCheckbox
                    className="chatbot-card-select chatbot-card-select--overlay"
                    checked={selectedIds.includes(link.id)}
                    onChange={(checked) =>
                      setSelectedIds((current) =>
                        checked
                          ? [...new Set([...current, link.id])]
                          : current.filter((id) => id !== link.id),
                      )
                    }
                    ariaLabel={`Sélectionner « ${label} »`}
                  />
                ) : (
                  <span className={`chatbot-status-pill is-${status.tone}`}>
                    <span className="chatbot-status-dot" aria-hidden="true" />
                    {status.label}
                  </span>
                )}
                <details
                  className="action-menu chatbot-card-menu"
                  onToggle={(event) => {
                    const details = event.currentTarget;
                    if (details.open) {
                      placeActionMenu(details);
                      return;
                    }
                    delete details.dataset.placement;
                    details
                      .querySelector<HTMLElement>(".action-menu-panel")
                      ?.style.removeProperty("--action-menu-max-height");
                  }}
                >
                  <summary className="chatbot-card-menu-trigger" aria-label="Autres actions">
                    ⋯
                  </summary>
                  <button
                    type="button"
                    className="action-menu-sheet-backdrop"
                    aria-label="Fermer le menu"
                    onClick={(event) => {
                      const details = event.currentTarget.closest("details");
                      if (details !== null) details.open = false;
                    }}
                  />
                  <div className="action-menu-panel chatbot-card-menu-panel">
                    <details
                      className="action-menu-group"
                      open={menuGroups.configuration}
                      onToggle={(event) =>
                        updateMenuGroup("configuration", event.currentTarget.open)
                      }
                    >
                      <summary className="action-menu-heading">Configuration</summary>
                      <div className="action-menu-group-body">
                        {canUpdate ? (
                          <button
                            type="button"
                            className="action-menu-entry"
                            onClick={() => router.push(`/liens/${link.id}/modifier?section=ia`)}
                          >
                            <span className="action-menu-entry-label">
                              <MenuEntryIcon name="ai" />
                              <strong>Intelligence artificielle</strong>
                            </span>
                          </button>
                        ) : null}
                        {canViewData ? (
                          <button
                            type="button"
                            className="action-menu-entry"
                            onClick={() => router.push(dataHrefFor(link))}
                          >
                            <span className="action-menu-entry-label">
                              <MenuEntryIcon name="data" />
                              <strong>Données associées</strong>
                            </span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="action-menu-entry"
                          onClick={() => router.push(displaySettingsHref)}
                        >
                          <span className="action-menu-entry-label">
                            <MenuEntryIcon name="display" />
                            <strong>Paramètres d’affichage</strong>
                          </span>
                        </button>
                        {canViewUsers ? (
                          <button
                            type="button"
                            className="action-menu-entry"
                            onClick={() => router.push(usersHrefFor(link))}
                          >
                            <span className="action-menu-entry-label">
                              <MenuEntryIcon name="users" />
                              <strong>Gérer les utilisateurs</strong>
                            </span>
                          </button>
                        ) : null}
                        {canUpdate ? (
                          <button
                            type="button"
                            className="action-menu-entry"
                            onClick={() => router.push(`/liens/${link.id}/identification`)}
                          >
                            <span className="action-menu-entry-label">
                              <MenuEntryIcon name="identification" />
                              <strong>Méthode d’identification</strong>
                            </span>
                          </button>
                        ) : null}
                        {canUpdate ? (
                          <button
                            type="button"
                            className="action-menu-entry"
                            onClick={() => router.push(`/liens/${link.id}/confidentialite`)}
                          >
                            <span className="action-menu-entry-label">
                              <MenuEntryIcon name="privacy" />
                              <strong>Confidentialité</strong>
                            </span>
                          </button>
                        ) : null}
                      </div>
                    </details>
                    <details
                      className="action-menu-group"
                      open={menuGroups.suivi}
                      onToggle={(event) => updateMenuGroup("suivi", event.currentTarget.open)}
                    >
                      <summary className="action-menu-heading">Suivi</summary>
                      <div className="action-menu-group-body">
                        {canViewConversations ? (
                          <button
                            type="button"
                            className="action-menu-entry"
                            onClick={() =>
                              router.push(chatbotContentHref("/conversations", link.label))
                            }
                          >
                            <span className="action-menu-entry-label">
                              <MenuEntryIcon name="conversations" />
                              <strong>Conversations</strong>
                            </span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="action-menu-entry"
                          onClick={() => setDetailsLinkId(link.id)}
                        >
                          <span className="action-menu-entry-label">
                            <MenuEntryIcon name="analytics" />
                            <strong>Analytique</strong>
                          </span>
                        </button>
                      </div>
                    </details>
                    {showActions ? (
                      <details
                        className="action-menu-group"
                        open={menuGroups.actions}
                        onToggle={(event) => updateMenuGroup("actions", event.currentTarget.open)}
                      >
                        <summary className="action-menu-heading">Actions</summary>
                        <div className="action-menu-group-body">
                          {canOpenProject && destination !== null ? (
                            <a href={destination} target="_blank" rel="noopener noreferrer">
                              <MenuEntryIcon name="external" />
                              Ouvrir le projet
                            </a>
                          ) : null}
                          {link.url !== null ? (
                            <button type="button" onClick={() => void doCopy(link)}>
                              <MenuEntryIcon name="copy" />
                              Copier le lien
                            </button>
                          ) : null}
                          {widgetEnabled ? (
                            <button
                              type="button"
                              disabled={loadingWidgetId === link.id}
                              onClick={() => void openWidgetCode(link)}
                            >
                              <MenuEntryIcon name="code" />
                              {loadingWidgetId === link.id
                                ? "Chargement…"
                                : "Copier le code widget"}
                            </button>
                          ) : null}
                          {canRegenerate ? (
                            <button
                              type="button"
                              disabled={generatingId === link.id}
                              onClick={() => void doRegenerate(link)}
                            >
                              <MenuEntryIcon name="generate" />
                              {generatingId === link.id ? "Génération…" : "Générer le lien"}
                            </button>
                          ) : null}
                          {canUpdate ? (
                            <button
                              type="button"
                              onClick={() =>
                                router.push(`/liens/${link.id}/deploiement-standalone`)
                              }
                            >
                              <MenuEntryIcon name="deploy" />
                              Déploiement standalone
                            </button>
                          ) : null}
                          {canExport ? (
                            <button
                              type="button"
                              onClick={() => router.push(`/liens/${link.id}/exporter`)}
                            >
                              <MenuEntryIcon name="export" />
                              Exporter le JSON
                            </button>
                          ) : null}
                          {canUpdate ? (
                            <button
                              type="button"
                              disabled={activationPendingId !== null}
                              onClick={() => void toggleActivation(link)}
                            >
                              <MenuEntryIcon name="power" />
                              {activationPendingId === link.id
                                ? "Mise à jour…"
                                : link.actif
                                  ? "Désactiver"
                                  : "Activer"}
                            </button>
                          ) : null}
                          {canRevoke ? (
                            <button
                              type="button"
                              className="danger"
                              onClick={() => void remove(link)}
                            >
                              <MenuEntryIcon name="trash" />
                              Supprimer
                            </button>
                          ) : null}
                        </div>
                      </details>
                    ) : null}
                  </div>
                </details>
              </div>
              <div className="chatbot-card-body">
                <h2 title={label}>{label}</h2>
                <p className="chatbot-card-creator">
                  <svg
                    className="chatbot-card-creator-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="8" r="3.2" />
                    <path d="M5.5 19c.8-3.1 3.2-4.8 6.5-4.8s5.7 1.7 6.5 4.8" />
                  </svg>
                  <strong>{link.createdByLabel ?? "Créateur non renseigné"}</strong>
                </p>
                <p className="chatbot-card-subtitle">
                  {[
                    projectOrientationLabel(link.projectOrientation),
                    link.description?.trim() || linkSurfaceSummary(link),
                  ]
                    .filter((entry): entry is string => entry !== null && entry !== "")
                    .join(" · ")}
                </p>
                <div className="chatbot-card-footer">
                  <span className="chatbot-card-visits">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 19V9M10 19V5M15 19v-7M20 19v-4" />
                    </svg>
                    {formatVisits(link.visitCount)} visite{link.visitCount > 1 ? "s" : ""}
                  </span>
                  {canUpdate ? (
                    <button
                      type="button"
                      className="btn small chatbot-card-manage"
                      onClick={() => router.push(`/liens/${link.id}/modifier`)}
                    >
                      Gérer <span aria-hidden="true">→</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn small chatbot-card-manage"
                      onClick={() => setDetailsLinkId(link.id)}
                    >
                      Consulter <span aria-hidden="true">→</span>
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}

        {visibleDrafts.map((draft) => {
          const step = draftStep(draft);
          const label = draft.label.trim() === "" ? "Brouillon sans nom" : draft.label;
          return (
            <article
              className="chatbot-card chatbot-card--links chatbot-card--draft"
              key={draft.id}
            >
              <div className="chatbot-card-media chatbot-card-media--draft">
                <div className="chatbot-card-draft-art">
                  <ProjectIcon />
                </div>
                {deletionSelectionActive ? (
                  <RoundCheckbox
                    className="chatbot-card-select chatbot-card-select--overlay"
                    checked={selectedDraftIds.includes(draft.id)}
                    onChange={(checked) =>
                      setSelectedDraftIds((current) =>
                        checked ? [...current, draft.id] : current.filter((id) => id !== draft.id),
                      )
                    }
                    ariaLabel={`Sélectionner « ${label} »`}
                  />
                ) : (
                  <span className="chatbot-status-pill is-muted">
                    <span className="chatbot-status-dot" aria-hidden="true" />
                    Brouillon
                  </span>
                )}
                {canUpdate || canRevoke ? (
                  <details
                    className="action-menu chatbot-card-menu"
                    onToggle={(event) => {
                      const details = event.currentTarget;
                      if (details.open) {
                        placeActionMenu(details);
                        return;
                      }
                      delete details.dataset.placement;
                      details
                        .querySelector<HTMLElement>(".action-menu-panel")
                        ?.style.removeProperty("--action-menu-max-height");
                    }}
                  >
                    <summary className="chatbot-card-menu-trigger" aria-label="Autres actions">
                      ⋯
                    </summary>
                    <button
                      type="button"
                      className="action-menu-sheet-backdrop"
                      aria-label="Fermer le menu"
                      onClick={(event) => {
                        const details = event.currentTarget.closest("details");
                        if (details !== null) details.open = false;
                      }}
                    />
                    <div className="action-menu-panel">
                      {canUpdate ? (
                        <button
                          type="button"
                          onClick={() => router.push(`/liens/brouillons/${draft.id}`)}
                        >
                          Reprendre
                        </button>
                      ) : null}
                      {canRevoke ? (
                        <button
                          type="button"
                          className="danger"
                          onClick={() => void removeDraft(draft)}
                        >
                          Supprimer
                        </button>
                      ) : null}
                    </div>
                  </details>
                ) : null}
              </div>
              <div className="chatbot-card-body">
                <h2 title={label}>{label}</h2>
                <p className="chatbot-card-creator">
                  <svg
                    className="chatbot-card-creator-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="8" r="3.2" />
                    <path d="M5.5 19c.8-3.1 3.2-4.8 6.5-4.8s5.7 1.7 6.5 4.8" />
                  </svg>
                  <strong>{draft.createdByLabel ?? "Créateur non renseigné"}</strong>
                </p>
                <p className="chatbot-card-subtitle">
                  Création en cours · Étape {step.current} / {step.total}
                </p>
                <div className="chatbot-card-footer">
                  <span className="chatbot-card-visits">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="8" />
                      <path d="M12 8v4l2.5 1.5" />
                    </svg>
                    Sauvegardé le {new Date(draft.updatedAt).toLocaleDateString("fr-FR")}
                  </span>
                  {canUpdate ? (
                    <button
                      type="button"
                      className="btn small chatbot-card-manage"
                      onClick={() => router.push(`/liens/brouillons/${draft.id}`)}
                    >
                      Reprendre <span aria-hidden="true">→</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}

        {visibleLinks.length === 0 && visibleDrafts.length === 0 ? (
          <div className="empty-state projects-empty" role="status">
            <strong>
              {allCount === 0 ? "Aucun projet pour le moment" : "Aucun projet trouvé"}
            </strong>
            <span>
              {allCount === 0
                ? canCreate
                  ? canImport
                    ? "Créez ou importez votre premier projet."
                    : "Créez votre premier projet."
                  : "Aucun projet n’est disponible."
                : "Modifiez les filtres ou choisissez un autre onglet."}
            </span>
          </div>
        ) : null}
      </div>
      <Pagination
        page={pagination.page}
        totalPages={pagination.totalPages}
        total={pagination.total}
        onPageChange={pagination.setPage}
        label="Pagination des projets"
      />

      {canCreate && newProjectOpen ? (
        <NewProjectChoiceModal
          onClose={() => setNewProjectOpen(false)}
          onAi={() => {
            setNewProjectOpen(false);
            router.push("/projets/nouveau");
          }}
          onManual={(orientation) => {
            setNewProjectOpen(false);
            router.push(projectCreationHref(orientation));
          }}
          {...(canImport
            ? {
                onImport: () => {
                  setNewProjectOpen(false);
                  router.push("/liens/importer");
                },
              }
            : {})}
        />
      ) : null}
      {detailsLinkId !== null
        ? (() => {
            const detailsLink = links.find((entry) => entry.id === detailsLinkId);
            return detailsLink === undefined ? null : (
              <ChatbotAnalysisModal
                link={detailsLink}
                aiProviders={aiProviders}
                nowIso={nowIso}
                canUpdate={canUpdate}
                canCreate={canCreate}
                canListAiProviders={canListAiProviders}
                canUseChat={canUseChat}
                canViewConversations={canViewConversations}
                canViewData={canViewData}
                onClose={() => setDetailsLinkId(null)}
                onCopy={() => void doCopy(detailsLink)}
                onPreview={() => {
                  const opening = assistantOpeningFor(detailsLink);
                  if (opening.availability.state !== "available") return;
                  if (opening.nature === "internal") router.push(opening.availability.href);
                  else window.open(opening.availability.href, "_blank", "noopener,noreferrer");
                }}
                onRegenerate={() => void doRegenerate(detailsLink)}
                onConversations={() =>
                  router.push(chatbotContentHref("/conversations", detailsLink.label))
                }
                onLeads={() => router.push(dataHrefFor(detailsLink))}
                onEdit={() => router.push(`/liens/${detailsLink.id}/modifier?section=ia`)}
              />
            );
          })()
        : null}
      {widgetCode !== null ? (
        <WidgetCodeModal
          snippet={widgetCode.snippet}
          embedUrl={widgetCode.embedUrl}
          onClose={() => setWidgetCode(null)}
        />
      ) : null}
    </div>
  );
}
