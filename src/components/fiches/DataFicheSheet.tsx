import Image from "next/image";
import type { FicheAttachment } from "@/domain/entities/attachment";
import type { TemplateField } from "@/domain/entities/chat-template";

type SchemaMap = Record<string, readonly TemplateField[]>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function humanize(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^./, (letter) => letter.toUpperCase());
}

function isEmpty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0) ||
    (isRecord(value) && Object.keys(value).length === 0)
  );
}

function scalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  return "";
}

function isUrl(value: string): boolean {
  return /^https?:\/\//i.test(value) || value.startsWith("/");
}

function fieldFor(
  schema: readonly TemplateField[] | undefined,
  key: string,
): TemplateField | undefined {
  return schema?.find((field) => field.name === key);
}

function renderScalar(value: unknown, field?: TemplateField) {
  if (typeof value === "boolean") return <span>{value ? "Oui" : "Non"}</span>;
  if (typeof value === "number") {
    return (
      <span>
        {String(value)}
        {field?.unit === undefined ? "" : ` ${field.unit}`}
      </span>
    );
  }
  const text = scalar(value);
  if (text === "") return <span className="muted-text">—</span>;
  if (field?.type === "url" || isUrl(text)) {
    return (
      <a className="data-sheet-link" href={text} target="_blank" rel="noreferrer">
        {text}
      </a>
    );
  }
  return <span className="data-sheet-text">{text}</span>;
}

function renderCell(value: unknown, field?: TemplateField) {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (isRecord(entry) ? JSON.stringify(entry) : scalar(entry)))
      .join(", ");
  }
  if (isRecord(value)) return JSON.stringify(value);
  return renderScalar(value, field);
}

function ObjectBlock({
  label,
  value,
  schema,
  schemas,
  open = false,
}: {
  label: string;
  value: Record<string, unknown>;
  schema?: readonly TemplateField[] | undefined;
  schemas: SchemaMap;
  open?: boolean;
}) {
  const entries = Object.entries(value);
  return (
    <details className="data-sheet-object" open={open}>
      <summary>
        <span>{label}</span>
        <span className="hint">
          {entries.length} champ{entries.length > 1 ? "s" : ""}
        </span>
      </summary>
      <dl className="data-sheet-object-fields">
        {entries.map(([key, entry]) => {
          const field =
            fieldFor(schema, key) ??
            fieldFor(
              schemas[schema?.find((item) => item.ficheKey !== undefined)?.ficheKey ?? ""],
              key,
            );
          return (
            <div className="data-sheet-object-field" key={key}>
              <dt>{field?.label ?? humanize(key)}</dt>
              <dd>{renderValue(entry, field, schemas, false)}</dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}

function ObjectTable({
  label,
  rows,
  schema,
}: {
  label: string;
  rows: Array<Record<string, unknown>>;
  schema?: readonly TemplateField[] | undefined;
}) {
  if (rows.length === 0) {
    return <span className="muted-text">Aucune ligne.</span>;
  }
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return (
    <div className="data-sheet-table-wrap">
      <table className="data-sheet-table">
        <caption>{label}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {fieldFor(schema, column)?.label ?? humanize(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${String(row[columns[0] ?? ""] ?? "row")}-${JSON.stringify(row)}`}>
              {columns.map((column) => (
                <td key={column}>{renderCell(row[column], fieldFor(schema, column))}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderValue(
  value: unknown,
  field: TemplateField | undefined,
  schemas: SchemaMap,
  openObject = false,
) {
  if (isEmpty(value)) return <span className="muted-text">—</span>;
  if (field?.type === "file" && typeof value === "string") {
    return (
      <a className="data-sheet-link" href={`/api/fiches/resource?key=${encodeURIComponent(value)}`}>
        Télécharger le fichier
      </a>
    );
  }
  if (field?.type === "image" && typeof value === "string") {
    return (
      <a className="data-sheet-link" href={value} target="_blank" rel="noreferrer">
        Voir l’image
      </a>
    );
  }
  if (Array.isArray(value)) {
    if (value.every((entry) => isRecord(entry))) {
      return (
        <ObjectTable
          label={field?.label ?? "Lignes"}
          rows={value as Array<Record<string, unknown>>}
          {...(field?.ficheKey === undefined ? {} : { schema: schemas[field.ficheKey] })}
        />
      );
    }
    if (value.every((entry) => !isRecord(entry) && !Array.isArray(entry))) {
      return (
        <span className="data-sheet-badges">
          {value.map((entry) => (
            <span className="badge muted" key={String(entry)}>
              {scalar(entry)}
            </span>
          ))}
        </span>
      );
    }
  }
  if (isRecord(value)) {
    return (
      <ObjectBlock
        label={field?.label ?? "Détail"}
        value={value}
        {...(field?.ficheKey === undefined ? {} : { schema: schemas[field.ficheKey] })}
        schemas={schemas}
        open={openObject}
      />
    );
  }
  return renderScalar(value, field);
}

export function DataFicheSheet({
  title,
  fields,
  data,
  attachmentsByField,
  image,
  schemas,
}: {
  title: string;
  fields: readonly TemplateField[];
  data: Record<string, unknown>;
  attachmentsByField: Map<string, FicheAttachment[]>;
  image: string | null;
  schemas: SchemaMap;
}) {
  const simpleFields = fields.filter((field) => {
    const value = data[field.name];
    return !isRecord(value) && !Array.isArray(value);
  });
  const complexFields = fields.filter((field) => {
    const value = data[field.name];
    return isRecord(value) || Array.isArray(value);
  });

  return (
    <article className="data-sheet">
      {image === null ? null : (
        <div className="data-sheet-image">
          <Image src={image} alt={title} width={960} height={640} unoptimized />
        </div>
      )}

      {simpleFields.length > 0 ? (
        <section className="data-sheet-section">
          <h2>Informations</h2>
          <div className="data-sheet-fields">
            {simpleFields.map((field) => {
              const attachments = attachmentsByField.get(field.name) ?? [];
              if (field.type === "file" && image !== null && attachments.length === 0) return null;
              const value = data[field.name];
              return (
                <div className="data-sheet-field" key={field.name}>
                  <span className="data-sheet-label">{field.label}</span>
                  <div className="data-sheet-value">
                    {attachments.length > 0 ? (
                      <ul className="data-document-list">
                        {attachments.map((attachment) => (
                          <li key={attachment.id}>
                            <a
                              className="data-sheet-link"
                              href={`/api/chat/attachments/${attachment.id}/file`}
                            >
                              Télécharger {attachment.originalName}
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      renderValue(value, field, schemas)
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {complexFields.map((field) => (
        <section className="data-sheet-section data-sheet-complex" key={field.name}>
          <h2>{field.label}</h2>
          {renderValue(data[field.name], field, schemas, true)}
        </section>
      ))}

      {simpleFields.length === 0 && complexFields.length === 0 ? (
        <div className="empty-state">
          <strong>Cette fiche ne contient aucun champ.</strong>
        </div>
      ) : null}
    </article>
  );
}
