import { describe, expect, it } from "vitest";
import {
  historyCursor,
  historyPage,
} from "@/application/use-cases/project-creation/project-history";
import { reviewGuidance } from "@/application/use-cases/project-creation/review-guidance";

describe("L4 · reprise et historique", () => {
  it("garde les curseurs PostgreSQL exacts et refuse les entrées invalides", () => {
    expect(historyCursor(null)).toBeNull();
    expect(historyCursor("9223372036854775807")).toBe("9223372036854775807");
    for (const bad of ["", "0", "01", "-1", "1.5", "2x", "9223372036854775808"])
      expect(() => historyCursor(bad)).toThrow();
  });
  it("borne chaque page et ne retourne ni requête, identifiants de session ni diagnostic brut", () => {
    const rows = Array.from({ length: 101 }, (_, i) => ({
      id: String(101 - i),
      stage: i === 0 ? "constructor" : "compose",
      occurred: new Date(0),
      seq: 1,
      duration_ms: 2,
      tone: "warning",
      attempt: 1,
      tokens: 123,
      quality: i === 0 ? "unknown" : "estimated",
      rule: "private",
      session_id: "private",
      prompt: "private",
    }));
    const page = historyPage(rows);
    expect(page.events).toHaveLength(100);
    expect(page.before).toBe("2");
    expect(page.events[0]).toMatchObject({ stage: null, unknown: true, tokens: null });
    expect(page.events[1]).toMatchObject({ stage: "compose", tokens: 123, estimated: true });
    expect(JSON.stringify(page)).not.toContain("private");
    expect(historyPage(rows.slice(-1)).before).toBeNull();
  });
  it("explique le blocage de la galerie sans divulguer le graphe privé", () => {
    const alert = reviewGuidance([
      { kind: "resolution_required", code: "template_unavailable" },
      { kind: "blocking", code: "binding_fiche_mapping_invalid" },
    ]);
    expect(alert).toContain("champs de la fiche");
    expect(reviewGuidance([{ kind: "blocking", code: "private" }])).not.toContain("private");
    expect(
      reviewGuidance([{ kind: "blocking", code: "organization_storage_quota_exceeded" }]),
    ).toContain("stockage");
  });
});
