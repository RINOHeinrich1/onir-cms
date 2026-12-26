import { describe, expect, it } from "vitest";
import {
  type AccountProfileSnapshot,
  accountProfileDto,
  prepareAccountProfileUpdate,
} from "@/application/use-cases/app-users/account-profile";
import { type AccountProfileValue, parseAccountProfilePatch } from "@/domain/account-profile";

function snapshot(): AccountProfileSnapshot {
  return {
    userId: "alice",
    linkId: "app-a",
    nom: "Alice",
    prenom: "",
    email: "alice@example.test",
    storedModelId: "model-a",
    storedVersion: 1,
    rowVersion: "1:timestamp",
    model: {
      id: "model-a",
      version: 1,
      fields: [
        { name: "nom", label: "Nom", type: "text", required: true },
        { name: "prenom", label: "Prénom", type: "text", required: false },
        { name: "email", label: "Email", type: "email", required: true },
        { name: "alias", label: "Alias", type: "text", required: true },
        { name: "quantity", label: "Quantité", type: "integer", required: true },
        { name: "choice", label: "Choix", type: "multi", required: false, options: ["A", "B"] },
        { name: "note", label: "Note", type: "text", required: false },
        { name: "document", label: "Document", type: "file", required: false },
        {
          name: "date",
          label: "Date",
          type: "date",
          required: false,
          defaultPolicy: { kind: "today" },
        },
      ],
    },
    data: {
      alias: "Alice A",
      quantity: 0,
      choice: ["A"],
      document: "secret-file",
      historical: false,
    },
  };
}

describe("ADR-0197 — profil personnel", () => {
  it("projects only authorized fields and one canonical identity", () => {
    const result = accountProfileDto(snapshot());
    expect(result.fields.map((f) => f.name)).toEqual([
      "alias",
      "quantity",
      "choice",
      "note",
      "document",
      "date",
    ]);
    expect(result.fields.find((f) => f.name === "quantity")?.value).toBe(0);
    expect(result.fields.find((f) => f.name === "note")).not.toHaveProperty("value");
    expect(result.fields.find((f) => f.name === "document")).toMatchObject({
      present: true,
      editable: false,
    });
    expect(JSON.stringify(result)).not.toContain("secret-file");
    expect(JSON.stringify(result)).not.toContain("historical");
    expect(result).not.toHaveProperty("userId");
  });
  it("preserves exact zero, null, absence, lists and opaque data", () => {
    const state = snapshot();
    const next = prepareAccountProfileUpdate(state, {
      revision: accountProfileDto(state).revision,
      nom: "Alice M",
      profileData: { quantity: 0, choice: ["B"], note: null },
    });
    expect(next.data).toEqual({
      ...state.data,
      nom: "Alice M",
      prenom: "",
      email: state.email,
      quantity: 0,
      choice: ["B"],
      note: null,
    });
    expect(state.data).not.toHaveProperty("note");
    expect(
      prepareAccountProfileUpdate(state, {
        revision: accountProfileDto(state).revision,
        profileData: { note: "" },
      }).data.note,
    ).toBe("");
    expect(
      prepareAccountProfileUpdate(state, { revision: accountProfileDto(state).revision }).data,
    ).not.toHaveProperty("note");
  });
  it("rejects unknown, identity, readonly and invalid values, including empty required", () => {
    const state = snapshot();
    const revision = accountProfileDto(state).revision;
    const invalid: Record<string, AccountProfileValue>[] = [
      { alias: "" },
      { quantity: "0" },
      { quantity: 1.2 },
      { choice: ["X"] },
      { choice: ["A", "A"] },
      { document: "new" },
      { date: "2026-12-25" },
      { historical: true },
      { email: "other@example.test" },
    ];
    for (const profileData of invalid)
      expect(() => prepareAccountProfileUpdate(state, { revision, profileData })).toThrow();
    expect(() => prepareAccountProfileUpdate({ ...state, data: {} }, { revision })).toThrow(
      "est obligatoire",
    );
  });
  it("rejects stale row/model and cross-model revisions", () => {
    const state = snapshot();
    const revision = accountProfileDto(state).revision;
    expect(() =>
      prepareAccountProfileUpdate({ ...state, rowVersion: "2:timestamp" }, { revision }),
    ).toThrow("modifié");
    const version2 = { ...state, model: { ...state.model!, version: 2 } };
    expect(() => prepareAccountProfileUpdate(version2, { revision })).toThrow("modifié");
    expect(
      prepareAccountProfileUpdate(version2, { revision: accountProfileDto(version2).revision })
        .modelVersion,
    ).toBe(2);
    expect(() =>
      accountProfileDto({ ...state, model: { ...state.model!, id: "model-b" } }),
    ).toThrow("changé");
  });
  it("legacy no-model keeps old data but cannot mutate arbitrary JSON", () => {
    const state = { ...snapshot(), model: null };
    const result = accountProfileDto(state);
    expect(result.fields).toEqual([]);
    expect(
      prepareAccountProfileUpdate(state, { revision: result.revision, prenom: "M" }).data,
    ).toEqual(state.data);
    expect(() =>
      prepareAccountProfileUpdate(state, {
        revision: result.revision,
        profileData: { alias: "X" },
      }),
    ).toThrow();
  });
  it("strict transport excludes principal, login email, malformed objects and prototype keys", () => {
    const revision = "a".repeat(64);
    expect(
      parseAccountProfilePatch({
        revision,
        profileData: { zero: 0, empty: "", nil: null, flag: false, list: ["A"] },
      }),
    ).toEqual({
      revision,
      profileData: { zero: 0, empty: "", nil: null, flag: false, list: ["A"] },
    });
    for (const bad of [
      { revision, appUserId: "bob" },
      { revision, email: "a" },
      { revision, profileData: { nested: {} } },
      { revision: "bad" },
      JSON.parse('{"revision":"' + revision + '","profileData":{"__proto__":"bad"}}'),
    ])
      expect(parseAccountProfilePatch(bad)).toBeNull();
  });
});
