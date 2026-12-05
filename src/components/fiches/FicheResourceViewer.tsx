import { nativeMediaKind } from "@/domain/file-formats";
import { ficheDashboardResourceMime } from "@/lib/fiche-image";

/** Présentation du dashboard uniquement. Aucun choix de rendu imposé au SDK. */
export function FicheResourceViewer({
  value,
  href,
  label,
  type,
}: {
  value: string;
  href: string;
  label: string;
  type: "file" | "image";
}) {
  const mime = ficheDashboardResourceMime(value);
  const kind = mime === null ? null : nativeMediaKind(mime);
  if (type === "file" && (kind === "audio" || kind === "video")) {
    return (
      <div className="data-resource-viewer">
        {kind === "video" ? (
          // biome-ignore lint/a11y/useMediaCaption: ressource utilisateur, aucune piste de sous-titres fournie par le modèle.
          <video aria-label={label} controls playsInline preload="none" src={href} />
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: ressource utilisateur, aucune piste de sous-titres fournie par le modèle.
          <audio aria-label={label} controls preload="none" src={href} />
        )}
        <a className="data-sheet-link" href={href} download>
          Télécharger le fichier
        </a>
      </div>
    );
  }
  return (
    <a className="data-sheet-link" href={href} target="_blank" rel="noreferrer">
      {type === "image" ? "Voir l’image" : "Consulter le fichier"}
    </a>
  );
}
