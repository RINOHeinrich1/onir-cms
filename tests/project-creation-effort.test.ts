import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ProjectCreationWizard } from "@/components/project-creation/ProjectCreationWizard";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

it("ADR-0204 — propose les efforts 3/5/8 et sélectionne trois essais par défaut", () => {
  const html = renderToStaticMarkup(createElement(ProjectCreationWizard, { initialFlowId: null }));
  const effort =
    html.split("Effort de correction automatique de l’IA")[1]?.split("</select>")[0] ?? "";
  expect(Array.from(effort.matchAll(/<option[^>]*value="(\d+)"/g), (match) => match[1])).toEqual([
    "3",
    "5",
    "8",
  ]);
  expect(effort).toMatch(/<option(?=[^>]*value="3")(?=[^>]*selected)[^>]*>/);
  expect(html).not.toContain("quota de phase D1");
});
