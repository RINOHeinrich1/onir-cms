import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "vitest";

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Fixture incomplète : ${label}`);
  return value;
}

import { projectTemplateFicheData } from "@/application/use-cases/visual-templates/project-template-fiche-data";
import type { TemplateDataContract } from "@/domain/data-contracts";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { TemplateFicheBinding } from "@/domain/template-fiche-data";
import {
  compileFicheMapping,
  projectFicheMapping,
  TemplateFicheError,
  type TemplateFicheRow,
} from "@/domain/template-fiche-mapping";

const manifest = JSON.parse(
  readFileSync("template-kit/template-immersive/onirtech.template.json", "utf8"),
);
// La fixture utilise les schémas réellement distribués par Immersive, sans approximation.
const contracts: TemplateDataContract[] = manifest.data.contracts;
const library = required(
  contracts.find((c) => c.key === "library"),
  "library",
);
const album = required(
  contracts.find((c) => c.key === "album"),
  "album",
);
const org = "11111111-1111-4111-8111-111111111111";
function model(id: string, key: string, fields: TemplateField[]): FicheCollecte {
  return {
    id,
    key,
    fields,
    organizationId: org,
    label: key,
    description: "",
    intent: "",
    instructions: "",
    renderTemplate: "",
    statuses: [],
    version: 1,
    createdBy: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}
function f(
  name: string,
  type: TemplateField["type"],
  extra: Partial<TemplateField> = {},
): TemplateField {
  return { name, label: name, type, required: false, ...extra };
}
const pages = model("22222222-2222-4222-8222-222222222222", "chapitres", [
  f("numero", "number"),
  f("texte", "textarea"),
  f("illustration", "image"),
  f("legende", "text"),
  f("confidentiel", "text"),
]);
const books = model("33333333-3333-4333-8333-333333333333", "ouvrages", [
  f("nom_publication", "text"),
  f("chapitres", "tableau_de_fiches", { ficheKey: pages.key }),
  f("secret", "text"),
]);
function snapshot(m: FicheCollecte, children: TemplateDefinition[] = []): TemplateDefinition {
  return {
    key: m.key,
    label: m.label,
    fields: m.fields,
    description: "",
    systemPrompt: "",
    renderTemplate: "",
    subFiches: children,
    sourceFicheId: m.id,
    sourceVersion: m.version,
  };
}
const row: TemplateFicheRow = {
  id: "livre-1",
  organizationId: org,
  modelId: books.id,
  createdAt: "2026-02-01T00:00:00Z",
  definition: snapshot(books, [snapshot(pages)]),
  data: {
    nom_publication: "Livre",
    secret: "privé",
    chapitres: [
      { numero: 0, texte: "Page 1", illustration: "orgs/test/file.png", confidentiel: "privé" },
    ],
  },
};
const mapping = {
  collection: "books",
  item: {
    id: { kind: "meta", key: "id" },
    title: { kind: "field", field: "nom_publication" },
    pages: {
      kind: "array",
      field: "chapitres",
      modelId: pages.id,
      modelVersion: 1,
      item: {
        index: { kind: "field", field: "numero" },
        text: { kind: "field", field: "texte" },
        image: { kind: "field", field: "illustration" },
      },
    },
  },
};
function compile(overrides: Partial<Parameters<typeof compileFicheMapping>[0]> = {}) {
  return compileFicheMapping({
    contract: library,
    root: books,
    models: [pages],
    modelVersion: 1,
    maxRows: 200,
    mapping,
    ...overrides,
  });
}
const resolve = async () => "https://example.test/signed-image";
function json(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}
function error(code: string) {
  return (e: unknown) => e instanceof TemplateFicheError && e.code === code;
}
it("projette exactement le contrat library réel et uniquement les champs sélectionnés", async () => {
  const paths: unknown[] = [];
  const result = await projectFicheMapping(compile(), [row], async (value) => {
    paths.push(value.path);
    return resolve();
  });
  assert.deepEqual(json(result), {
    data: {
      books: [
        {
          id: "livre-1",
          title: "Livre",
          pages: [{ index: 0, text: "Page 1", image: "https://example.test/signed-image" }],
        },
      ],
    },
    truncated: false,
  });
  assert.deepEqual(paths, [["chapitres", 0, "illustration"]]);
});
it("projette album réel et constante racine, sans media_id inventé", async () => {
  const c = compile({
    contract: album,
    root: pages,
    mapping: {
      collection: "pages",
      constants: { title: "Album" },
      item: { id: { kind: "meta", key: "id" }, caption: { kind: "field", field: "legende" } },
    },
  });
  const result = await projectFicheMapping(c, [
    {
      ...row,
      modelId: pages.id,
      definition: snapshot(pages),
      data: { legende: "Légende", confidentiel: "privé" },
    },
  ]);
  assert.deepEqual(json(result.data), {
    title: "Album",
    pages: [{ id: "livre-1", caption: "Légende" }],
  });
});
it("refuse un contrat avec inputs et une révision obsolète", () => {
  assert.throws(
    () =>
      compile({
        contract: { ...library, inputs: [{ key: "langue", type: "string", required: true }] },
      }),
    error("DATA_CONTRACT_INVALID"),
  );
  assert.throws(() => compile({ modelVersion: 2 }), error("DATA_CONTRACT_INVALID"));
});
it("refuse les cibles inconnues et dangereuses", () => {
  for (const key of ["private", "constructor", "prototype", "__proto__"])
    assert.throws(
      () =>
        compile({
          mapping: {
            ...mapping,
            item: { ...mapping.item, [key]: { kind: "field", field: "secret" } },
          },
        }),
      error("DATA_CONTRACT_INVALID"),
    );
});
it("refuse la copie brute, les sources inconnues et les champs requis non mappés", () => {
  for (const item of [
    { id: { kind: "meta", key: "organizationId" }, title: mapping.item.title },
    { id: mapping.item.id, title: { kind: "field", field: "does_not_exist" } },
    { id: mapping.item.id },
    { ...mapping.item, pages: { kind: "field", field: "chapitres" } },
  ])
    assert.throws(() => compile({ mapping: { ...mapping, item } }), error("DATA_CONTRACT_INVALID"));
});
it("refuse un sous-modèle hors tenant, version ou clé", () => {
  for (const child of [
    { ...pages, organizationId: "autre" },
    { ...pages, version: 2 },
    { ...pages, key: "autre" },
  ])
    assert.throws(() => compile({ models: [child] }), error("DATA_CONTRACT_INVALID"));
});
it("refuse fiche hors tenant ou modèle", async () => {
  await assert.rejects(
    projectFicheMapping(compile(), [{ ...row, organizationId: "autre" }], resolve),
    error("DATA_UNAUTHORIZED"),
  );
  await assert.rejects(
    projectFicheMapping(compile(), [{ ...row, modelId: pages.id }], resolve),
    error("DATA_UNAUTHORIZED"),
  );
});
it("refuse une valeur historique incompatible, une sous-fiche absente et un modèle recréé", async () => {
  await assert.rejects(
    projectFicheMapping(
      compile(),
      [
        {
          ...row,
          definition: snapshot(
            {
              ...books,
              fields: [
                f("nom_publication", "number"),
                required(books.fields[1], "books.fields[1]"),
              ],
            },
            [snapshot(pages)],
          ),
        },
      ],
      resolve,
    ),
    error("DATA_CONTRACT_INVALID"),
  );
  await assert.rejects(
    projectFicheMapping(compile(), [{ ...row, definition: snapshot(books) }], resolve),
    error("DATA_CONTRACT_INVALID"),
  );
  await assert.rejects(
    projectFicheMapping(
      compile(),
      [
        {
          ...row,
          definition: snapshot(books, [
            { ...snapshot(pages), sourceFicheId: "44444444-4444-4444-8444-444444444444" },
          ]),
        },
      ],
      resolve,
    ),
    error("DATA_CONTRACT_INVALID"),
  );
});
it("refuse entier non entier, titre absent et type brut non valide", async () => {
  for (const data of [
    { chapitres: [] },
    { ...row.data, chapitres: [{ numero: 0.5, texte: "x" }] },
    { ...row.data, chapitres: [{ numero: "0", texte: "x" }] },
    { ...row.data, nom_publication: null },
  ])
    await assert.rejects(
      projectFicheMapping(compile(), [{ ...row, data }], resolve),
      error("DATA_CONTRACT_INVALID"),
    );
});
it("omet une image optionnelle non résolue sans supprimer le livre", async () => {
  const withoutResolver = json(await projectFicheMapping(compile(), [row]));
  assert.equal(withoutResolver.data.books.length, 1);
  assert.equal(withoutResolver.data.books[0].pages[0].image, undefined);
  const invalidResolver = json(
    await projectFicheMapping(compile(), [row], async () => "orgs/private/image.png"),
  );
  assert.equal(invalidResolver.data.books.length, 1);
  assert.equal(invalidResolver.data.books[0].pages[0].image, undefined);
});
it("limite la collection racine et signale la troncature", async () => {
  const c = compile({ maxRows: 1 });
  assert.equal(c.maxRows, 1);
  assert.equal(compile().maxRows, 50);
  const result = await projectFicheMapping(c, [row, { ...row, id: "extra" }], resolve);
  assert.equal(result.truncated, true);
  assert.equal((result.data.books as unknown[]).length, 1);
});
it("refuse de tronquer les collections enfants", async () => {
  await assert.rejects(
    projectFicheMapping(
      compile(),
      [
        {
          ...row,
          data: {
            ...row.data,
            chapitres: Array.from({ length: 41 }, (_, numero) => ({ numero, texte: "x" })),
          },
        },
      ],
      resolve,
    ),
    error("DATA_LIMIT"),
  );
});
it("retourne un résultat vide valide", async () => {
  assert.deepEqual(await projectFicheMapping(compile(), []), {
    data: { books: [] },
    truncated: false,
  });
});
it("respecte le budget eager", async () => {
  const c = compile({ contract: { ...library, loading: "eager" } });
  await assert.rejects(
    projectFicheMapping(c, [
      {
        ...row,
        data: {
          ...row.data,
          chapitres: Array.from({ length: 40 }, (_, numero) => ({
            numero,
            texte: "x".repeat(2000),
          })),
        },
      },
    ]),
    error("DATA_LIMIT"),
  );
});
it("relit les données à chaque appel, transmet limit+1, utilise les IDs stables", async () => {
  const binding: Extract<
    TemplateFicheBinding,
    {
      mode: "fiche_model";
    }
  > = {
    id: "config",
    organizationId: org,
    templateVersionId: "version",
    contractKey: library.key,
    linkId: null,
    surface: null,
    mode: "fiche_model",
    modelId: books.id,
    modelVersion: 1,
    revision: 1,
    maxRows: 100,
    mapping,
  };
  let count = 0;
  const deps = {
    models: {
      findById: async (organizationId: string, id: string) => {
        assert.equal(organizationId, org);
        return [pages, books].find((m) => m.id === id) ?? null;
      },
    },
    reader: {
      list: async (input: { limit: number; modelId: string; modelVersion: number }) => {
        assert.equal(input.limit, 51);
        assert.equal(input.modelId, books.id);
        assert.equal(input.modelVersion, 1);
        return [{ ...row, data: { ...row.data, nom_publication: `Livre ${++count}` } }];
      },
    },
    resolveResource: resolve,
  };
  const input = {
    organizationId: org,
    linkId: "link",
    templateVersionId: "version",
    surface: "page" as const,
    contract: library,
    binding,
  };
  assert.notDeepEqual(
    await projectTemplateFicheData(deps, input),
    await projectTemplateFicheData(deps, input),
  );
  assert.equal(count, 2);
});
it("projette un objet enfant, les multi et les fichiers multiples sans conversion implicite", async () => {
  const parent = model(books.id, "parent", [
    f("detail", "fiche", { ficheKey: pages.key }),
    f("tags", "multi", { options: ["a", "b"] }),
    f("fichiers", "file", { file: { accept: ["application/pdf"], maxFiles: 2, maxBytes: 10000 } }),
  ]);
  const contract: TemplateDataContract = {
    ...library,
    schema: {
      type: "object",
      required: ["items"],
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            required: ["detail", "tags", "files"],
            properties: {
              detail: {
                type: "object",
                required: ["text"],
                properties: { text: { type: "string" } },
              },
              tags: { type: "array", items: { type: "string" } },
              files: { type: "array", items: { type: "string", format: "uri" } },
            },
          },
        },
      },
    },
  };
  const c = compile({
    contract,
    root: parent,
    mapping: {
      collection: "items",
      item: {
        detail: {
          kind: "object",
          field: "detail",
          modelId: pages.id,
          modelVersion: 1,
          item: { text: { kind: "field", field: "texte" } },
        },
        tags: { kind: "field", field: "tags" },
        files: { kind: "field", field: "fichiers" },
      },
    },
  });
  const paths: unknown[] = [];
  const value = {
    ...row,
    definition: snapshot(parent, [snapshot(pages)]),
    data: {
      detail: { texte: "Détail", confidentiel: "privé" },
      tags: ["a", "b"],
      fichiers: ["a.pdf", "b.pdf"],
    },
  };
  const result = await projectFicheMapping(c, [value], async (input) => {
    paths.push(input.path);
    return `https://example.test/${input.reference}`;
  });
  assert.deepEqual(json(result.data), {
    items: [
      {
        detail: { text: "Détail" },
        tags: ["a", "b"],
        files: ["https://example.test/a.pdf", "https://example.test/b.pdf"],
      },
    ],
  });
  assert.deepEqual(paths, [
    ["fichiers", 0],
    ["fichiers", 1],
  ]);
  await assert.rejects(
    projectFicheMapping(c, [{ ...value, data: { ...value.data, tags: ["hors-option"] } }], resolve),
    error("DATA_CONTRACT_INVALID"),
  );
});
it("les snapshots anciens structurellement compatibles restent lisibles", async () => {
  function historical(definition: TemplateDefinition): TemplateDefinition {
    const { sourceFicheId: _id, sourceVersion: _version, ...rest } = definition;
    return { ...rest, subFiches: (rest.subFiches ?? []).map(historical) };
  }
  assert.deepEqual(
    json(
      await projectFicheMapping(
        compile(),
        [{ ...row, definition: historical(snapshot(books, [snapshot(pages)])) }],
        resolve,
      ),
    ),
    json(await projectFicheMapping(compile(), [row], resolve)),
  );
});

it("projette l’index de ligne sans champ métier ni auto-increment", async () => {
  const pagesMapping = {
    ...mapping,
    item: {
      ...mapping.item,
      pages: {
        ...mapping.item.pages,
        item: {
          ...mapping.item.pages.item,
          index: { kind: "meta", key: "index" },
        },
      },
    },
  };
  const twoPages = {
    ...row,
    data: {
      ...row.data,
      chapitres: [
        { numero: 10, texte: "A", illustration: "orgs/test/a.png", confidentiel: "privé" },
        { numero: 20, texte: "B", illustration: "orgs/test/b.png", confidentiel: "privé" },
      ],
    },
  };
  const projected = json(
    await projectFicheMapping(compile({ mapping: pagesMapping }), [twoPages], resolve),
  );
  assert.deepEqual(
    projected.data.books[0].pages.map((page: { index: number }) => page.index),
    [0, 1],
  );
});

it("accepte une image externe et omet seulement une image optionnelle invalide", async () => {
  const external = {
    ...row,
    data: {
      ...row.data,
      chapitres: [
        {
          numero: 0,
          texte: "Externe",
          illustration: "https://images.example.test/photo.jpg",
          confidentiel: "privé",
        },
        {
          numero: 1,
          texte: "Invalide",
          illustration: "javascript:alert(1)",
          confidentiel: "privé",
        },
      ],
    },
  };
  const safeResolve = async (value: { reference: string }) => {
    if (value.reference.startsWith("https://")) return value.reference;
    throw new TemplateFicheError("DATA_CONTRACT_INVALID", "$", "Référence invalide");
  };
  const projected = json(await projectFicheMapping(compile(), [external], safeResolve));
  assert.equal(projected.data.books.length, 1);
  assert.equal(projected.data.books[0].pages[0].image, "https://images.example.test/photo.jpg");
  assert.equal(projected.data.books[0].pages[1].image, undefined);
});

it("applique les conditions aux lectures et aux ressources projetées", async () => {
  const { resolveProjectedTemplateResource, projectTemplateResource } = await import(
    "@/application/use-cases/visual-templates/template-fiche-resource"
  );
  const previous = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "template-resource-test-secret";
  try {
    const key = `orgs/${org}/fiche-resources/44444444-4444-4444-8444-444444444444.png`;
    const published = {
      ...row,
      data: { ...row.data, chapitres: [{ numero: 0, texte: "Page", illustration: key }] },
    };
    const binding = {
      id: "binding",
      organizationId: org,
      templateVersionId: "version",
      contractKey: library.key,
      linkId: null,
      surface: null,
      mode: "fiche_model",
      modelId: books.id,
      modelVersion: 1,
      revision: 1,
      maxRows: 1,
      mapping,
      conditions: [{ field: "nom_publication", operator: "eq", value: "Livre" }],
    } as const;
    // Le tableau est mutable dans le contrat de persistance.
    const input = {
      organizationId: org,
      linkId: "link",
      templateVersionId: "version",
      surface: "widget" as const,
      contract: library,
      binding: { ...binding, conditions: [...binding.conditions] },
    };
    const scope = {
      organizationId: org,
      linkId: "link",
      templateVersionId: "version",
      surface: "widget" as const,
      contractKey: library.key,
      modelId: books.id,
      bindingId: binding.id,
      bindingRevision: binding.revision,
    };
    const access = projectTemplateResource(scope, {
      row: published,
      field: required(pages.fields[2], "pages.fields[2]"),
      path: ["chapitres", 0, "illustration"],
      reference: key,
    }).access;
    let rows = [published];
    const deps = {
      models: {
        findById: async (_org: string, id: string) =>
          [books, pages].find((m) => m.id === id) ?? null,
      },
      reader: {
        list: async (
          query: Parameters<
            import("@/application/ports/template-fiche-data-repository").TemplateFicheReader["list"]
          >[0],
        ) => {
          assert.deepEqual(query.conditions, binding.conditions);
          assert.equal(query.limit, 2);
          return rows;
        },
      },
    };
    assert.equal(await resolveProjectedTemplateResource(deps, input, access), key);
    assert.equal(
      await resolveProjectedTemplateResource(deps, input, { ...access, bindingId: "other" }),
      null,
    );
    assert.equal(
      await resolveProjectedTemplateResource(deps, input, { ...access, surface: "page" }),
      null,
    );
    rows = [];
    assert.equal(await resolveProjectedTemplateResource(deps, input, access), null);
    rows = [{ ...published, id: "first" }, published];
    assert.equal(await resolveProjectedTemplateResource(deps, input, access), null);
    rows = [published];
    const unmapped = {
      ...mapping,
      item: {
        ...mapping.item,
        pages: {
          ...mapping.item.pages,
          item: { index: mapping.item.pages.item.index, text: mapping.item.pages.item.text },
        },
      },
    };
    assert.equal(
      await resolveProjectedTemplateResource(
        deps,
        { ...input, binding: { ...input.binding, mapping: unmapped } },
        access,
      ),
      null,
    );
    await assert.rejects(
      projectTemplateFicheData(deps, {
        ...input,
        binding: {
          ...input.binding,
          conditions: [{ field: "absent", operator: "eq", value: "x" }],
        },
      }),
      error("DATA_CONTRACT_INVALID"),
    );
  } finally {
    if (previous === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previous;
  }
});
