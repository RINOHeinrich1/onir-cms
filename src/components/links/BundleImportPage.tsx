"use client";

import { useCallback, useState } from "react";
import { UiSelect } from "@/components/ui/UiSelect";
import { BundleImportLegacyPage } from "./BundleImportLegacyPage";
import { ProjectBundleImportPanel } from "./ProjectBundleImportPanel";

type Family = "auto" | "project" | "legacy";
type Source = { text: string; archive: Uint8Array | null; name: string };

function isProjectText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(trimmed) as { format?: unknown };
    return parsed.format === "onir.project-bundle";
  } catch {
    return false;
  }
}
function isProjectArchive(bytes: Uint8Array): boolean {
  const tail = bytes.subarray(Math.max(0, bytes.byteLength - 8192));
  const head = bytes.subarray(0, Math.min(8192, bytes.byteLength));
  const decode = (part: Uint8Array) => {
    let out = "";
    for (const byte of part) out += String.fromCharCode(byte);
    return out;
  };
  const sample = `${decode(head)}${decode(tail)}`;
  return sample.includes("project.json") && !sample.includes("chatbot.json");
}
function isProjectSource(source: Source): boolean {
  if (source.archive !== null) return isProjectArchive(source.archive);
  return isProjectText(source.text);
}

export function BundleImportPage({ canImportData }: { canImportData: boolean }) {
  const [family, setFamily] = useState<Family>("auto");
  const [source, setSource] = useState<Source>({ text: "", archive: null, name: "" });
  const onSourceChange = useCallback((next: Source) => setSource(next), []);
  const detected: "project" | "legacy" =
    family === "project"
      ? "project"
      : family === "legacy"
        ? "legacy"
        : isProjectSource(source)
          ? "project"
          : "legacy";
  return (
    <>
      <div className="panel" style={{ maxWidth: 960, margin: "24px auto 0", padding: "16px 24px" }}>
        <label className="field">
          Type de document importé
          <UiSelect value={family} onChange={(event) => setFamily(event.target.value as Family)}>
            <option value="auto">
              Détection automatique (projet portable ou assistant historique)
            </option>
            <option value="project">Projet portable (onir.project-bundle)</option>
            <option value="legacy">Assistant historique (.onir-chatbot / V1)</option>
          </UiSelect>
        </label>
        <p className="hint">
          Les projets portables réutilisent les interfaces, données, traitements et accès du projet.
          Le bundle assistant historique reste accepté pour compatibilité.
        </p>
      </div>
      {detected === "project" ? (
        <ProjectBundleImportPanel
          key={`project-${source.archive !== null ? source.name : "json"}`}
          canImportData={canImportData}
          initialText={source.text}
          initialArchive={source.archive}
          initialArchiveName={source.name}
        />
      ) : (
        <BundleImportLegacyPage canImportData={canImportData} onSourceChange={onSourceChange} />
      )}
    </>
  );
}
