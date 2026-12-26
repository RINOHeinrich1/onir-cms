import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type APIResponse, type BrowserContext, expect, type Page, test } from "@playwright/test";

import { localOrigins, localQualification, localTarget } from "../../scripts/lib/m07-local-target";

const local = localQualification ? localTarget() : null;
const BASE = local ? localOrigins[0] : "https://preprod-cms.onirtech.com";
const phase = process.env.M07_PHASE;
if (!(local ? ["ui", "off", "on", "expiry"] : ["ui", "off", "on"]).includes(phase ?? ""))
  throw new Error("Set M07_PHASE=ui|off|on");
const fixturePath = process.env.M07_FIXTURE_FILE ?? "/tmp/onir-m07-fixture.json";
const f = () => {
  const x = JSON.parse(readFileSync(fixturePath, "utf8"));
  if (x.base !== BASE || !/^RECETTE-M07-[a-f0-9]{10}$/.test(x.prefix))
    throw new Error("Wrong fixture manifest");
  return x;
};
function group(name: string): any {
  const x = f();
  if (!x.groups[name])
    throw new Error(
      "BLOCKED fixture " +
        name +
        (local ? " (see private setup log)" : ": " + (x.errors[name] ?? "not created")),
    );
  return x.groups[name];
}
const actor = (name: string) => f().actors[name];
const scope = (p: string) => test.skip(phase !== p, "Group intentionally in phase " + p);
async function cookie(ctx: BrowserContext, value: string) {
  const i = value.indexOf("=");
  await ctx.clearCookies();
  await ctx.addCookies([
    {
      name: value.slice(0, i),
      value: value.slice(i + 1),
      url: BASE,
      httpOnly: true,
      secure: !local,
      sameSite: "Lax",
    },
  ]);
}
const use = async (page: Page, a: { cookie: string }) => cookie(page.context(), a.cookie);
async function json(r: APIResponse, label: string, expected = 200) {
  expect(r.status(), label).toBe(expected);
  return r.json();
}
const routes = (v: string) => "/api/business-views/" + v;
const attachment = (v: string, a: string) => routes(v) + "/attachments/" + a;
const pageView = (v: string) => "/donnees/vues-metier/" + v;
function wait(page: Page, path: string, method: string) {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname === path && r.request().method() === method,
    { timeout: 30000 },
  );
}
async function mutation(
  page: Page,
  path: string,
  method: string,
  click: () => Promise<void>,
  status = 200,
) {
  const pending = wait(page, path, method);
  await click();
  const r = await pending;
  expect(r.status(), method + " " + path).toBe(status);
  return { payload: r.request().postDataJSON(), body: await r.json() };
}
async function readAttachment(page: Page, v: string, a: string) {
  const x = await json(await page.request.get(routes(v) + "/attachments"), "list attachments");
  const found = (x.attachments ?? []).find((r: any) => r.id === a);
  expect(found, "attachment in list").toBeTruthy();
  return found;
}
async function readonly(sql: string, values: unknown[]) {
  const url = local?.owner ?? new URL(process.env.M07_PREPROD_DATABASE_URL ?? "postgres://invalid");
  if (
    !local &&
    (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.port !== "5436" ||
      url.pathname !== "/onir_cms")
  )
    throw new Error("BLOCKED no confirmed preprod read probe");
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: url.toString(),
    max: 1,
    options: "-c default_transaction_read_only=on",
  });
  try {
    return (await pool.query(sql, values)).rows;
  } finally {
    await pool.end();
  }
}
async function fingerprint(v: string, a: string) {
  const rows = await readonly(
    'SELECT validated_contract_version AS "validatedContractVersion",validated_contract_hash AS "validatedContractHash",validated_semantic_hash AS "validatedSemanticHash" FROM business_view_attachments WHERE organization_id=$1 AND business_view_id=$2 AND id=$3',
    [actor("admin").tenant, v, a],
  );
  expect(rows.length).toBe(1);
  return rows[0];
}
async function plannerCount(conversationId?: string) {
  const rows = conversationId
    ? await readonly(
        "SELECT count(*)::int AS n FROM chat_link_ai_usage WHERE organization_id=$1 AND conversation_id=$2 AND operation='search_v2_plan'",
        [actor("admin").tenant, conversationId],
      )
    : await readonly(
        "SELECT count(*)::int AS n FROM ai_usage_events WHERE organization_id=$1 AND usage='search_v2_plan'",
        [actor("admin").tenant],
      );
  return rows[0].n as number;
}
async function menu(page: Page, label: string, action: string) {
  await page.getByRole("button", { name: "Actions pour " + label, exact: true }).click();
  await page.getByRole("button", { name: action, exact: true }).click();
}
async function edit(page: Page, g: any) {
  await page.goto(pageView(g.view));
  await menu(page, g.link.label, "Modifier");
  await expect(page.getByRole("dialog")).toBeVisible();
}
const input = (page: Page, key: string) =>
  page.getByLabel("Valeur par défaut pour " + key, { exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Enregistrer l’attachement", exact: true }).click();

test("UI — paramètres typés, null explicite et absence", async ({ page }) => {
  scope("ui");
  const g = group("ui");
  await use(page, actor("admin"));
  await page.goto(pageView(g.view));
  const run = () =>
    mutation(page, routes(g.view) + "/execute", "POST", () =>
      page.getByRole("button", { name: "Exécuter l’analyse", exact: true }).click(),
    );
  await page.locator("#bv-param-categorie").fill("X");
  await page.locator("#bv-param-categorie").fill("");
  await page.locator("#bv-param-minimum").fill("0");
  await page.locator("button#bv-param-actif").click();
  await page.getByRole("option", { name: "Non", exact: true }).click();
  let r = await run();
  expect(r.payload.parameters).toEqual({ categorie: "", minimum: 0, actif: false });
  expect(r.body.result.rows).toEqual([["", 0, false]]);
  await expect(page.getByText("1 ligne(s)", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
  await page
    .locator(".field")
    .filter({ has: page.locator("#bv-param-categorie") })
    .getByRole("checkbox", { name: "Valeur nulle explicite (NULL)" })
    .check();
  r = await run();
  expect(r.payload.parameters).toEqual({ categorie: null });
  expect(r.body.result.rowCount).toBe(3);
  await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
  r = await run();
  expect(r.payload.parameters).toEqual({});
  expect(r.body.result.rowCount).toBe(3);
});
test("UI — relecture et sauvegarde exacte des defaults d'attachement", async ({ page }) => {
  scope("ui");
  const g = group("ui");
  await use(page, actor("admin"));
  await json(
    await page.request.patch(attachment(g.view, g.attachment), {
      data: { runtimeDefaults: { categorie: null, minimum: 0, actif: false } },
    }),
    "reset dedicated fixture defaults",
  );
  await edit(page, g);
  await expect(input(page, "categorie")).toHaveAttribute("placeholder", /NULL/);
  await expect(input(page, "minimum")).toHaveValue("0");
  await expect(page.locator('select[aria-label="Valeur par défaut pour actif"]')).toHaveValue(
    "false",
  );
  await input(page, "categorie").fill("X");
  await input(page, "categorie").fill("");
  const r = await mutation(page, attachment(g.view, g.attachment), "PATCH", () => save(page));
  expect(r.payload.runtimeDefaults).toEqual({ categorie: "", minimum: 0, actif: false });
  await edit(page, g);
  await expect(input(page, "categorie")).toHaveValue("");
  await expect(input(page, "categorie")).not.toHaveAttribute("placeholder", /NULL/);
  await expect(input(page, "minimum")).toHaveValue("0");
  await expect(page.locator('select[aria-label="Valeur par défaut pour actif"]')).toHaveValue(
    "false",
  );
});
test("UI — deux éditeurs concurrents, 409 et aucune perte", async ({ page }) => {
  scope("ui");
  const g = group("ui");
  await use(page, actor("admin"));
  await json(
    await page.request.patch(attachment(g.view, g.attachment), {
      data: { runtimeDefaults: { categorie: "", minimum: 0, actif: false } },
    }),
    "reset dedicated conflict fixture",
  );
  await edit(page, g);
  const second = await page.context().newPage();
  await edit(second, g);
  await input(page, "minimum").fill("1");
  await input(second, "minimum").fill("2");
  const route = attachment(g.view, g.attachment);
  const first = await mutation(page, route, "PATCH", () => save(page));
  expect(first.payload.expectedUpdatedAt).toBeTruthy();
  const stale = await mutation(second, route, "PATCH", () => save(second), 409);
  expect(stale.payload.expectedUpdatedAt).toBe(first.payload.expectedUpdatedAt);
  await expect(second.getByText(/Attachement modifié entre-temps/).first()).toBeVisible();
  await edit(page, g);
  await expect(input(page, "minimum")).toHaveValue("1");
  await second.close();
});
test("UI — promotion réelle du zéro, version +1 et affichage", async ({ page }) => {
  scope("ui");
  const g = group("ui");
  await use(page, actor("admin"));
  await page.goto(pageView(g.promotion));
  const before = (await json(await page.request.get(routes(g.promotion)), "read version")).view;
  // Known static risk: the panel exists but is not currently rendered.
  await page
    .getByRole("button", { name: "Définir des valeurs par défaut", exact: true })
    .click({ timeout: 15000 });
  await page.getByRole("checkbox", { name: /minimum.*Valeur de test actuelle/i }).check();
  const r = await mutation(page, routes(g.promotion) + "/parameter-defaults/promote", "POST", () =>
    page.getByRole("button", { name: "Définir comme valeurs par défaut", exact: true }).click(),
  );
  expect(r.payload.defaults).toEqual({ minimum: 0 });
  const after = (await json(await page.request.get(routes(g.promotion)), "read published version"))
    .view;
  expect(after.parameterContractVersion).toBe(before.parameterContractVersion + 1);
  expect(after.runtimeDefaults.minimum).toBe(0);
  await page.reload();
  await expect(
    page.getByText("Contrat de paramètres : version " + after.parameterContractVersion, {
      exact: true,
    }),
  ).toBeVisible();
});
test("UI — revalidation après promotion, même si le panneau promotion a échoué", async ({
  page,
}) => {
  scope("ui");
  const g = group("ui");
  await use(page, actor("admin"));
  let v = (await json(await page.request.get(routes(g.revalidation)), "read version")).view;
  if (local) {
    // Reproduce the original dependency bug: the panel is already mounted
    // when the contract version changes, and must refresh without reload.
    expect(v.parameterContractVersion).toBe(1);
    await page.goto(pageView(g.revalidation));
    await expect(page.getByText("Contrat compatible", { exact: true })).toBeVisible();
    const before = await fingerprint(g.revalidation, g.revalidateAttach);
    expect(before.validatedContractVersion).toBe(v.parameterContractVersion);
    await page.getByRole("button", { name: "Définir des valeurs par défaut", exact: true }).click();
    await page.getByRole("checkbox", { name: /minimum.*Valeur de test actuelle/i }).check();
    const promotion = await mutation(
      page,
      routes(g.revalidation) + "/parameter-defaults/promote",
      "POST",
      () =>
        page.getByRole("button", { name: "Définir comme valeurs par défaut", exact: true }).click(),
    );
    expect(promotion.payload.defaults).toEqual({ minimum: 0 });
    const updated = (
      await json(await page.request.get(routes(g.revalidation)), "read promoted version")
    ).view;
    expect(updated.parameterContractVersion).toBe(v.parameterContractVersion + 1);
    expect(updated.runtimeDefaults.minimum).toBe(0);
    v = updated;
    const stale = await fingerprint(g.revalidation, g.revalidateAttach);
    expect(stale).toEqual(before);
    await expect(page.getByText("À revalider", { exact: true })).toBeVisible();
  } else {
    if (v.parameterContractVersion === 1) {
      await json(
        await page.request.post(routes(g.revalidation) + "/parameter-defaults/promote", {
          data: { defaults: { minimum: 0 } },
        }),
        "independent HTTP promotion",
      );
      v = (await json(await page.request.get(routes(g.revalidation)), "read promoted version"))
        .view;
    }
    await page.goto(pageView(g.revalidation));
  }
  await page.getByRole("button", { name: "Actions pour " + g.link.label, exact: true }).click();
  const pending = wait(
    page,
    attachment(g.revalidation, g.revalidateAttach) + "/revalidate",
    "POST",
  );
  await page.getByRole("button", { name: "Revalider le contrat", exact: true }).click();
  const response = await pending;
  expect(response.status()).toBe(200);
  expect((await response.json()).attachment.validatedContractVersion).toBe(
    v.parameterContractVersion,
  );
  const stored = await fingerprint(g.revalidation, g.revalidateAttach);
  expect(stored.validatedContractVersion).toBe(v.parameterContractVersion);
  if (local) {
    expect(stored.validatedContractHash).toBeTruthy();
    expect(stored.validatedSemanticHash).toBeTruthy();
    await expect(page.getByText("Contrat compatible", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Contrat compatible", { exact: true })).toBeVisible();
    console.log("PROOF UI #5: stale before, current in HTTP/SQL and UI after reload");
  }
});
test("RBAC — admin écrit, lecteur lit mais ne modifie pas, autre org ne lit pas", async ({
  page,
}) => {
  scope("ui");
  const g = group("ui");
  await use(page, actor("admin"));
  const path = attachment(g.view, g.attachment);
  await json(await page.request.patch(path, { data: { cacheTtlSeconds: 15 } }), "admin mutation");
  await use(page, actor("reader"));
  await json(await page.request.get(routes(g.view)), "reader read");
  await page.goto(pageView(g.view));
  await expect(page.getByRole("heading", { name: f().prefix + "-ui", exact: true })).toBeVisible();
  expect((await page.request.patch(path, { data: { cacheTtlSeconds: 16 } })).status()).toBe(403);
  expect(
    (
      await page.request.post(routes(g.view) + "/parameter-defaults/promote", {
        data: { defaults: { minimum: 22 } },
      })
    ).status(),
  ).toBe(403);
  await use(page, actor("other"));
  expect((await page.request.get(routes(g.view))).status()).toBe(404);
  expect([403, 404]).toContain(
    (await page.request.patch(path, { data: { cacheTtlSeconds: 17 } })).status(),
  );
  await use(page, actor("admin"));
  const stored = await readAttachment(page, g.view, g.attachment);
  expect(stored.cacheTtlSeconds).toBe(15);
});
test("Version incompatible — refus runtime + refus revalidation, empreintes intactes", async ({
  page,
}) => {
  scope("ui");
  const g = group("incompatible");
  await use(page, actor("admin"));
  const before = await fingerprint(g.view, g.attachment);
  expect(before.validatedContractVersion).toBeLessThan(g.version);
  const r = await page.request.post("/api/business-views/runtime/execute", {
    data: { attachmentId: g.attachment, chatLinkId: g.link.id, surface: "page", parameters: {} },
  });
  expect(r.status()).toBe(409);
  expect(JSON.stringify(await r.json())).toMatch(
    /ATTACHMENT_NEEDS_VALIDATION|CONTRACT_INCOMPATIBLE/,
  );
  const reject = await page.request.post(attachment(g.view, g.attachment) + "/revalidate", {
    data: {},
  });
  expect(reject.status()).toBe(409);
  expect((await reject.json()).compatibility).toBe("incompatible");
  const after = await fingerprint(g.view, g.attachment);
  for (const k of ["validatedContractVersion", "validatedContractHash", "validatedSemanticHash"])
    expect(after[k]).toEqual(before[k]);
});

async function chat(page: Page, g: any, person: any, question: string) {
  await use(page, person);
  const start = await json(
    await page.request.post("/api/chat/history/start", {
      data: { token: g.link.token },
      timeout: 30000,
    }),
    "history start",
  );
  console.log("conversation for trace", start.conversationId);
  const providerReplies = async () => {
    const rows = await readonly(
      "SELECT count(*)::int AS n FROM ai_usage_events WHERE organization_id=$1 AND provider_id=$2 AND model=$3 AND usage='chat_reply'",
      [actor("admin").tenant, f().provider.id, f().provider.model],
    );
    return rows[0].n as number;
  };
  const providerBefore = local ? await providerReplies() : 0;
  const reply = await json(
    await page.request.post("/api/chat", {
      data: {
        conversationId: start.conversationId,
        content: question,
        clientMessageId: randomUUID(),
      },
      timeout: 160000,
    }),
    "real chat",
  );
  expect(reply.message, "real assistant message").toBeTruthy();
  expect(typeof reply.message.content).toBe("string");
  expect(reply.message.content.trim().length).toBeGreaterThan(0);
  if (local) {
    await expect
      .poll(
        async () => {
          const rows = await readonly(
            "SELECT count(*)::int AS n FROM chat_link_ai_usage WHERE organization_id=$1 AND conversation_id=$2 AND operation='chat_reply'",
            [actor("admin").tenant, start.conversationId],
          );
          return rows[0].n as number;
        },
        { timeout: 15000, message: "Expected real chat_reply usage for this conversation" },
      )
      .toBeGreaterThan(0);
    // Organization usage events are provider-scoped but not always conversation-scoped.
    // The tenant is synthetic and one worker makes sequential requests.
    await expect
      .poll(providerReplies, {
        timeout: 15000,
        message: "Expected reply usage on configured real provider/model",
      })
      .toBeGreaterThan(providerBefore);
    // Exact conversation from this turn; /history/start would create a new one.
    writeFileSync(
      local.work + "/turn-" + g.link.id + "-" + person.id + ".json",
      JSON.stringify({ conversationId: start.conversationId }),
      { mode: 0o600, flag: "wx" },
    );
  }
  return { id: start.conversationId, message: reply.message };
}
function noLeak(message: any, foreign: string) {
  expect(JSON.stringify(message)).not.toContain(foreign);
}
const searchQuestion =
  "Retrouve mon basket. Donne exactement son nom complet et cite sa fiche source. Ne modifie pas son nom.";
for (const mode of ["legacy", "v2"]) {
  test("Chat réel " + mode + " — isolation Alice/Bob dans source et texte", async ({ page }) => {
    scope("off");
    const g = group(mode);
    for (const [p, other] of [
      [g.alice, g.bob],
      [g.bob, g.alice],
    ]) {
      const count = await plannerCount();
      const r = await chat(page, g, p, searchQuestion);
      if (mode === "v2") {
        if (local)
          await expect.poll(() => plannerCount(r.id), { timeout: 15000 }).toBeGreaterThan(0);
        else await expect.poll(() => plannerCount(), { timeout: 15000 }).toBeGreaterThan(count);
      } else expect(await plannerCount()).toBe(count);
      const cards = (r.message.sources ?? []).filter((s: any) => s.modelKey === g.model.key);
      expect(cards.length, "positive control: actual matching fiche source").toBeGreaterThan(0);
      expect(JSON.stringify(cards)).toContain(p.marker);
      noLeak(r.message, other.marker);
      expect(r.message.content).toContain(p.marker);
      if (local)
        console.log("PROOF Search V2: planner, own source and final text, no foreign marker");
    }
  });
}
const assistantQuestion =
  "Utilise la vue métier Calcul M07 de mes ventes. Filtre le paramètre categorie exactement sur B. Donne le nom exact de la ligne et son total, sans changer le nom. Cite le résultat.";
for (const key of ["starter", "immersive"]) {
  test("Assistant " + key + " — flag OFF, aucun résultat ni fuite", async ({ page }) => {
    scope("off");
    const g = group(local ? key + "_off" : key);
    for (const p of [g.alice, g.bob]) {
      const r = await chat(page, g, p, assistantQuestion);
      expect((r.message.sources ?? []).some((s: any) => s.modelKey === "business_view")).toBe(
        false,
      );
      noLeak(r.message, g.alice.marker);
      noLeak(r.message, g.bob.marker);
      if (local)
        console.log("PROOF assistant OFF: real reply, no business_view card or private markers");
    }
  });
  test(
    "Assistant " + key + " — flag ON, filtre B, vraie source et texte sans fuite",
    async ({ page }) => {
      scope("on");
      const g = group(key);
      for (const [p, other] of [
        [g.alice, g.bob],
        [g.bob, g.alice],
      ]) {
        const r = await chat(page, g, p, assistantQuestion);
        const card = (r.message.sources ?? []).find(
          (s: any) => s.modelKey === "business_view" && s.id === g.attachment,
        );
        expect(card, "positive control: real business_view card").toBeTruthy();
        const data = JSON.parse(card.fields.find((x: any) => x.key === "rows").value);
        expect(data.columns).toEqual(["categorie", "nom", "total"]);
        expect(data.rows).toEqual([["B", p.marker + "B", 200]]);
        expect(r.message.content).toContain(p.marker + "B");
        if (local) expect(r.message.content).toMatch(/\b200\b/);
        noLeak(r.message, other.marker);
        noLeak(r.message, p.marker + "A");
      }
    },
  );
  test(
    "Template " + key + " — source conversationnelle publiée réellement visible",
    async ({ page }) => {
      scope("on");
      const g = group(key);
      if (!g.template) throw new Error("BLOCKED platform template not installed: " + key);
      // Local ON cases immediately precede the corresponding template case.
      // Reopen genuine persisted conversations for both users; no new LLM call.
      for (const [p, other] of local
        ? [
            [g.alice, g.bob],
            [g.bob, g.alice],
          ]
        : [[g.alice, g.bob]]) {
        if (local) {
          await use(page, p);
          const file = local.work + "/turn-" + g.link.id + "-" + p.id + ".json";
          if (!existsSync(file))
            throw new Error("BLOCKED ON prerequisite: actual chat turn missing");
          const start = JSON.parse(readFileSync(file, "utf8"));
          const history = await json(
            await page.request.get("/api/chat/messages?conversationId=" + start.conversationId),
            "real persisted history",
          );
          const message = history.messages.find((m: any) =>
            (m.sources ?? []).some(
              (card: any) =>
                card.modelKey === "business_view" &&
                card.id === g.attachment &&
                JSON.stringify(card).includes(p.marker + "B"),
            ),
          );
          if (!message)
            throw new Error(
              "BLOCKED ON prerequisite: real persisted own business_view source absent",
            );
          expect(message.content).toContain(p.marker + "B");
          noLeak(message, other.marker);
        } else {
          const r = await chat(page, g, p, assistantQuestion);
          expect(JSON.stringify(r.message.sources ?? [])).toContain(p.marker + "B");
        }
        await page.goto("/l/" + g.link.token);
        const tag = "onirtech-template-" + key;
        await expect(page.locator(tag)).toBeAttached({ timeout: 35000 });
        if (key === "immersive") {
          // Immersive boots its 3D scene asynchronously: wait for its explicit readiness marker.
          await expect(page.locator(tag)).toHaveAttribute("data-onirtech-ready", "1", {
            timeout: 35000,
          });
          const button = page.getByText("Discuter", { exact: true }).first();
          await expect(button).toBeVisible({ timeout: 35000 });
          await button.click();
        }
        const card = page
          .locator(tag)
          .locator(".source-card")
          .filter({ hasText: p.marker + "B" })
          .last();
        await expect(card).toBeVisible({ timeout: 35000 });
        await expect(card).not.toContainText(other.marker);
        if (local) {
          await expect(
            page.locator(tag).locator(".source-card").filter({ hasText: other.marker }),
          ).toHaveCount(0);
          console.log("PROOF template: own persisted card visible, foreign card absent");
        }
      }
    },
  );
}

test("Host iframe — eager, lazy réel, changement de session même Chromium", async ({ page }) => {
  scope("on");
  const g = group("host");
  const seen: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/chat/data")
      try {
        seen.push(r.postDataJSON().contract);
      } catch {}
  });
  for (const [p, other] of [
    [g.alice, g.bob],
    [g.bob, g.alice],
  ]) {
    await use(page, p);
    seen.length = 0;
    await page.goto("/l/" + g.link.token);
    const frame = page.frameLocator("iframe.template-frame");
    await expect(frame.locator("#eager")).toContainText(g.shared, { timeout: 35000 });
    await expect(frame.locator("#result")).toHaveText("");
    expect(seen).not.toContain("prive");
    const pending = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/chat/data" &&
        r.request().postDataJSON()?.contract === "prive",
    );
    await frame.locator("#lazy").click();
    const res = await pending;
    expect(res.status()).toBe(200);
    const data = await res.json();
    expect(data.data.rows).toEqual([["basket " + p.marker]]);
    await expect(frame.locator("#result")).toContainText(p.marker);
    await expect(frame.locator("#result")).not.toContainText(other.marker);
    expect(seen).toContain("prive");
  }
});
function signed(x: any): string | undefined {
  if (typeof x === "string") {
    try {
      const u = new URL(x, BASE);
      if (u.origin === BASE && u.pathname === "/api/chat/source-resource")
        return u.pathname + u.search;
    } catch {}
  } else if (x && typeof x === "object")
    for (const v of Object.values(x)) {
      const r = signed(v);
      if (r) return r;
    }
}
async function node(n: 0 | 1, path: string, c: string, data?: any) {
  if (process.env.M07_NODE_PROBE !== "yes")
    throw new Error("BLOCKED direct authorized node probes not enabled");
  const headers: Record<string, string> = { cookie: c, "content-type": "application/json" };
  // No Basic Auth credentials forwarded outside their public HTTPS origin.
  const r = await fetch((local ? localOrigins[n] : "http://127.0.0.1:" + (3200 + n)) + path, {
    method: data === undefined ? "GET" : "POST",
    headers,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
  });
  return r;
}
test("Ressource — navigation Chromium iframe via action Host", async ({ page, context }) => {
  scope("on");
  const g = group("host");
  const r = await chat(page, g, g.alice, "Retrouve mon basket. Cite sa fiche source et sa photo.");
  expect(signed(r.message.sources), "source with signed URL").toBeTruthy();
  if (local) {
    expect(JSON.stringify(r.message.sources ?? [])).toContain(g.alice.marker);
    noLeak(r.message, g.bob.marker);
    writeFileSync(
      local.work + "/chat-resource.json",
      JSON.stringify({
        path: signed(r.message.sources),
        conversationId: r.id,
        messageId: r.message.id,
      }),
      { mode: 0o600, flag: "wx" },
    );
  }
  // Prove the browser-facing source link invokes the actual Host openMedia action.
  await page.goto("/l/" + g.link.token);
  const resource = page
    .frameLocator("iframe.template-frame")
    .getByRole("button", { name: "Ressource privée", exact: true })
    .first();
  await expect(resource).toBeVisible({ timeout: 35000 });
  const opened = context.waitForEvent("page", { timeout: 15000 });
  await resource.click();
  const popup = await opened;
  await popup.waitForLoadState("domcontentloaded");
  expect(new URL(popup.url()).pathname).toBe("/api/chat/source-resource");
  if (local) {
    const u = new URL(popup.url()),
      original = new URL(signed(r.message.sources)!, BASE);
    expect(u.origin).toBe(BASE);
    for (const k of [
      "organizationId",
      "linkId",
      "sourceId",
      "modelKey",
      "fieldKey",
      "digest",
      "locator",
    ])
      expect(u.searchParams.get(k)).toBe(original.searchParams.get(k));
    const actual = await popup.request.get(popup.url(), { maxRedirects: 0 });
    expect(actual.status()).toBe(200);
    expect(
      createHash("sha256")
        .update(await actual.body())
        .digest("hex"),
    ).toBe(g.photoSha);
    console.log("PROOF #17: actual iframe Host navigation to chat resource, same source and bytes");
  }
  await popup.close();
});
test("Ressource privée réelle — iframe, octets, rejeu et révocation deux nœuds", async ({
  page,
  context,
}) => {
  scope("on");
  const g = group("host");
  let proof: { path: string; conversationId: string; messageId: string };
  if (local) {
    const file = local.work + "/chat-resource.json";
    if (!existsSync(file)) throw new Error("BLOCKED actual chat resource missing from #17");
    proof = JSON.parse(readFileSync(file, "utf8"));
    await use(page, g.alice);
    const history = await json(
      await page.request.get("/api/chat/messages?conversationId=" + proof.conversationId),
      "persisted chat source",
    );
    const message = history.messages.find((m: any) => m.id === proof.messageId);
    expect(message).toBeTruthy();
    expect(JSON.stringify(message.sources ?? [])).toContain(g.alice.marker);
    noLeak(message, g.bob.marker);
  } else {
    const r = await chat(
      page,
      g,
      g.alice,
      "Retrouve mon basket. Cite sa fiche source et sa photo.",
    );
    expect(JSON.stringify(r.message.sources ?? [])).toContain(g.alice.marker);
    const path = signed(r.message.sources);
    expect(path, "signed source URL issued by real chat").toBeTruthy();
    proof = { path: path!, conversationId: r.id, messageId: r.message.id };
  }
  const p = proof.path;
  const nav = local ? await page.request.get(p, { maxRedirects: 0 }) : await page.goto(p);
  expect(nav?.status()).toBe(200);
  expect(
    createHash("sha256")
      .update(await nav!.body())
      .digest("hex"),
  ).toBe(g.photoSha);
  if (local) {
    const expires = Number(new URL(p, BASE).searchParams.get("t")?.split(".")[0]);
    expect(Number.isSafeInteger(expires) && expires > Date.now()).toBe(true);
    // Private handoff for optional natural-expiry proof. Never include in report/archive.
    writeFileSync(local.work + "/expiry.json", JSON.stringify({ ...proof, expires }), {
      mode: 0o600,
      flag: "wx",
    });
  }
  await use(page, g.bob);
  expect([401, 403, 404]).toContain((await page.request.get(p, { maxRedirects: 0 })).status());
  await context.clearCookies();
  expect([401, 403, 404]).toContain((await page.request.get(p, { maxRedirects: 0 })).status());
  if (local)
    for (const n of [0, 1] as const) {
      expect([401, 403, 404]).toContain((await node(n, p, g.bob.cookie)).status);
      expect([401, 403, 404]).toContain((await node(n, p, "")).status);
    }
  await use(page, g.alice);
  for (const n of [0, 1] as const) {
    const positive = await node(n, p, g.alice.cookie);
    expect(positive.status).toBe(200);
    expect(
      createHash("sha256")
        .update(Buffer.from(await positive.arrayBuffer()))
        .digest("hex"),
    ).toBe(g.photoSha);
  }
  expect((await node(0, "/api/app-auth/logout", g.alice.cookie, {})).status).toBe(200);
  for (const n of [0, 1] as const)
    expect([401, 403, 404]).toContain((await node(n, p, g.alice.cookie)).status);
  if (local)
    console.log("PROOF #18: bytes match / Bob, anonymous, revoked cookie denied / 2 nodes");
});
test("Sessions révoquées — contrôle positif puis historique refusé sur chaque nœud", async ({
  page,
}) => {
  scope("on");
  const g = group("revocation");
  const q = await chat(page, g, g.alice, searchQuestion);
  const path = "/api/chat/messages?conversationId=" + q.id;
  for (const n of [0, 1] as const) expect((await node(n, path, g.alice.cookie)).status).toBe(200);
  expect((await node(0, "/api/app-auth/logout", g.alice.cookie, {})).status).toBe(200);
  for (const n of [0, 1] as const)
    expect([401, 403, 404]).toContain((await node(n, path, g.alice.cookie)).status);
});

if (local) {
  test("Ressource privée — expiration naturelle de l’URL du chat, session valide", async ({
    page,
  }) => {
    scope("expiry");
    const file = local!.work + "/expiry.json";
    if (!existsSync(file)) throw new Error("BLOCKED no actual URL from successful chat");
    const proof = JSON.parse(readFileSync(file, "utf8"));
    const g = group("host");
    if (Date.now() <= proof.expires) {
      if (process.env.M07_LOCAL_EXPIRY !== "wait")
        throw new Error("BLOCKED natural expiry not elapsed");
      const remaining = proof.expires - Date.now() + 2000;
      expect(remaining).toBeLessThanOrEqual(3605000);
      test.setTimeout(remaining + 120000);
      await new Promise<void>((done) => setTimeout(done, remaining));
    }
    const login = await json(
      await page.request.post("/api/app-auth/login", {
        data: { token: g.link.token, email: g.alice.email, password: g.alice.password },
      }),
      "fresh real Alice login",
    );
    expect(login.step).toBe("authenticated");
    const history = await json(
      await page.request.get("/api/chat/messages?conversationId=" + proof.conversationId),
      "fresh authorized history",
    );
    const message = history.messages.find((m: any) => m.id === proof.messageId);
    expect(message).toBeTruthy();
    const fresh = signed(message.sources);
    expect(fresh).toBeTruthy();
    expect(fresh).not.toBe(proof.path);
    const old = new URL(proof.path, BASE),
      current = new URL(fresh!, BASE);
    for (const k of [
      "organizationId",
      "linkId",
      "sourceId",
      "modelKey",
      "fieldKey",
      "digest",
      "locator",
    ])
      expect(current.searchParams.get(k)).toBe(old.searchParams.get(k));
    const positive = await page.request.get(fresh!, { maxRedirects: 0 });
    expect(positive.status()).toBe(200);
    expect(
      createHash("sha256")
        .update(await positive.body())
        .digest("hex"),
    ).toBe(g.photoSha);
    expect((await page.request.get(proof.path, { maxRedirects: 0 })).status()).toBe(404);
    console.log(
      "PROOF expiry: same resource / fresh Alice auth and fresh URL positive / naturally expired URL 404",
    );
  });
}
