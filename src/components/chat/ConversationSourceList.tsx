import type { LightboxImage } from "@/components/ui/Lightbox";
import type { SourceField } from "@/domain/conversation-sources";
import { isExternalSourceUrl, isSourceObject } from "@/domain/conversation-sources";
import { nativeMediaKind } from "@/domain/file-formats";
import type { ChatMessageDto } from "./types";

function safeResourceUrl(value: unknown): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: refus des espaces/contrôles dans les URLs
  if (typeof value !== "string" || /[\\\u0000-\u0020\u007f]/.test(value)) return null;
  return value.startsWith("/api/chat/source-resource?") || isExternalSourceUrl(value)
    ? value
    : null;
}

function Fields({
  fields,
  onImage,
  depth = 0,
}: {
  fields: SourceField[];
  onImage: (image: LightboxImage) => void;
  depth?: number;
}) {
  if (depth > 3) return null;
  return fields.map((field) => {
    const value = field.value;
    if (field.type === "fiche" || field.type === "tableau_de_fiches") {
      const rows = (Array.isArray(value) ? value : [value]).filter(isSourceObject);
      return (
        <div key={field.key} className="chat-source-field">
          <strong>{field.label}</strong>
          {rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: sous-fiches sans ID, ordre contractuel
            <div className="chat-source-card" key={index}>
              <strong>{row.label}</strong>
              <Fields fields={row.fields} onImage={onImage} depth={depth + 1} />
            </div>
          ))}
        </div>
      );
    }
    if (["image", "file", "url"].includes(field.type)) {
      const urls = [
        ...new Set(
          (Array.isArray(value) ? value : [value]).flatMap((entry) => safeResourceUrl(entry) ?? []),
        ),
      ];
      const kind =
        field.type === "url"
          ? null
          : field.mime === undefined
            ? field.type === "image"
              ? "image"
              : null
            : nativeMediaKind(field.mime);
      return urls.length === 0 ? null : (
        <div key={field.key} className="chat-source-field">
          {urls.map((url) =>
            kind === "image" ? (
              <button
                key={url}
                type="button"
                className="chat-media-zoom"
                aria-label={`Agrandir : ${field.label}`}
                onClick={() => onImage({ url, libelle: field.label })}
              >
                {/* biome-ignore lint/performance/noImgElement: URL signée ou ressource externe */}
                <img className="chat-media-photo" src={url} alt={field.label} loading="lazy" />
              </button>
            ) : (
              <div key={url}>
                {kind === "audio" ? (
                  // biome-ignore lint/a11y/useMediaCaption: fichier audio fourni par l'utilisateur
                  <audio controls preload="none" src={url} />
                ) : kind === "video" ? (
                  // biome-ignore lint/a11y/useMediaCaption: fichier vidéo fourni par l'utilisateur
                  <video controls preload="none" src={url} />
                ) : null}
                <a className="chat-media-lien" href={url} target="_blank" rel="noopener noreferrer">
                  {field.label}
                </a>
              </div>
            ),
          )}
        </div>
      );
    }
    if (value === null || value === "") return null;
    const text = Array.isArray(value)
      ? value.filter((entry) => typeof entry === "string").join(" · ")
      : typeof value === "object"
        ? ""
        : String(value);
    if (text === "") return null;
    return (
      <div key={field.key} className="chat-source-field">
        <strong>{field.label}</strong>
        <span>
          {text}
          {field.type === "number" && field.unit ? ` ${field.unit}` : ""}
        </span>
      </div>
    );
  });
}

function ViewSource({ fields }: { fields: SourceField[] }) {
  const serialized = fields.find((f) => f.key === "rows")?.value;
  if (typeof serialized !== "string") return null;
  try {
    const { columns, rows } = JSON.parse(serialized) as { columns: string[]; rows: unknown[][] };
    if (
      !Array.isArray(columns) ||
      !columns.every((key) => typeof key === "string") ||
      !Array.isArray(rows) ||
      !rows.every(Array.isArray)
    )
      return null;
    return (
      <div style={{ overflowX: "auto" }}>
        <table>
          <caption>{fields.find((f) => f.key === "rows")?.label}</caption>
          <thead>
            <tr>
              {columns.map((key) => (
                <th key={key} scope="col">
                  {key}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: résultat SQL immuable et sans identifiant
              <tr key={i}>
                {columns.map((key, j) => (
                  <td key={key}>{String(row[j] ?? "—")}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } catch {
    return <p>{serialized}</p>;
  }
}

export function ConversationSourceList({
  message,
  onImage,
}: {
  message: ChatMessageDto;
  onImage: (image: LightboxImage) => void;
}) {
  const sources = message.sources ?? [];
  if (sources.length === 0) return null;
  return (
    <section className="chat-sources" aria-label="Sources de la réponse">
      {sources.map((source) => (
        <div className="chat-source-card" key={`${source.modelKey}:${source.id}`}>
          {source.modelKey === "business_view" && <span className="badge">Vue métier</span>}
          <strong>{source.label}</strong>
          {source.modelKey === "business_view" ? (
            <>
              <Fields fields={source.fields.filter((f) => f.key !== "rows")} onImage={onImage} />
              <ViewSource fields={source.fields} />
            </>
          ) : (
            <Fields fields={source.fields} onImage={onImage} />
          )}
        </div>
      ))}
    </section>
  );
}
