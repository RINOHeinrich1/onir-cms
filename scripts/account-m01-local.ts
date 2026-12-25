/**
 * ADR-0197 M01 — fixtures for a disposable local DB only.
 * Real public logins, real imports, actual Playwright assertions. No AI or SMTP.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { Pool, type PoolClient } from "pg";
import { generateLinkToken, hashLinkToken } from "../src/domain/link-token";
import { hashPassword } from "../src/domain/password";
import { hashAppUserPassword } from "../src/infrastructure/auth/app-user-password";

function required(name: string) {
  const value = process.env[name];
  assert(value, `Variable requise: ${name}`);
  return value;
}
function localUrl(name: string, protocol: "http:" | "postgresql:") {
  const url = new URL(required(name));
  assert(
    url.protocol === protocol || (protocol === "postgresql:" && url.protocol === "postgres:"),
    `Protocole interdit: ${name}`,
  );
  assert(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), `Hôte non local: ${name}`);
  return url;
}
const dbUrl = localUrl("ONIR_ACCOUNT_M01_DB_URL", "postgresql:");
const dbName = decodeURIComponent(dbUrl.pathname.slice(1));
assert(/^onir_[a-z0-9_]+_test$/.test(dbName), "Base jetable onir_*_test obligatoire");
assert.equal(
  required("ONIR_ACCOUNT_M01_CONFIRM_DB"),
  dbName,
  "Confirmation base jetable incorrecte",
);
const node1 = localUrl("ONIR_ACCOUNT_NODE1", "http:").origin;
const node2 = localUrl("ONIR_ACCOUNT_NODE2", "http:").origin;
assert.notEqual(node1, node2, "Deux origines locales différentes requises");
const base = node1;
const profileRecipe = process.env.ONIR_ACCOUNT_RECIPE === "m02";
const passwordRecipe = process.env.ONIR_ACCOUNT_RECIPE === "m03";
const twoFactorRecipe = process.env.ONIR_ACCOUNT_RECIPE === "m04";
const qualificationRecipe = process.env.ONIR_ACCOUNT_RECIPE === "m05";
const needsAdmin = twoFactorRecipe || qualificationRecipe;
const smtpControl = needsAdmin ? localUrl("ONIR_ACCOUNT_M04_SMTP_HTTP", "http:").origin : "";
const smtpPort = needsAdmin ? Number(required("ONIR_ACCOUNT_M04_SMTP_PORT")) : 0;
if (needsAdmin) assert(Number.isInteger(smtpPort) && smtpPort >= 1024 && smtpPort <= 65535);
const candidate =
  twoFactorRecipe || qualificationRecipe
    ? "1.14.0"
    : passwordRecipe
      ? "1.13.0"
      : profileRecipe
        ? "1.12.0"
        : "1.11.0";
const pool = new Pool({ connectionString: dbUrl.toString() });
const run = randomBytes(5).toString("hex");
const org = randomUUID();
const adminId = randomUUID();
const email = `import-${run}@m01.example.test`;
const adminPassword = secret();
const recipeAdminId = randomUUID();
const recipeAdminEmail = `m04-admin-${run}@m04.example.test`;
const recipeAdminPassword = secret();
const sharedM03Password = secret();
const sharedM04Passwords = { Alice: secret(), Bob: secret() };
function secret() {
  return `M01!${randomBytes(24).toString("base64url")}`;
}
async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
async function preflight() {
  const r = await pool.query(
    `SELECT current_database() AS name, current_user AS role,
     EXISTS(SELECT 1 FROM schema_migrations WHERE name='0177_app_user_credential_version.sql') AS migrated`,
  );
  assert.equal(r.rows[0].name, dbName);
  assert.equal(r.rows[0].migrated, true, "Migrations jusqu'à 0177 requises");
  assert.notEqual(r.rows[0].role, "onir_app", "Connexion de fixture distincte du rôle runtime");
  if (qualificationRecipe) {
    assert.equal(dbName, "onir_account_m05_test", "Base M05 jetable attendue");
    assert.equal(
      process.env.STORAGE_DRIVER,
      "disk",
      "STORAGE_DRIVER=disk obligatoire pour la recette M05",
    );
    assert(process.env.MEDIA_DIR, "MEDIA_DIR jetable partagé obligatoire");
    const role = (
      await pool.query(`SELECT NOT rolsuper AND NOT rolbypassrls
      AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relowner=pg_roles.oid AND relnamespace='public'::regnamespace) AS ok
      FROM pg_roles WHERE rolname='onir_app'`)
    ).rows[0];
    assert.equal(role?.ok, true, "onir_app non propriétaire/NOBYPASSRLS requis");
    assert.equal(
      (
        await pool.query(
          "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name='0178_app_user_personal_two_factor.sql') AS ok",
        )
      ).rows[0].ok,
      true,
    );
    const health = await fetch(`${smtpControl}/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    assert(health.ok && (await health.json()).ok === true, "SMTP local non disponible");
  }
  if (twoFactorRecipe) {
    assert(
      ["onir_account_m04_test", "onir_account_m05_test"].includes(dbName),
      "Base M04/M05 jetable attendue",
    );
    assert.equal(
      (
        await pool.query(
          "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name='0178_app_user_personal_two_factor.sql') AS ok",
        )
      ).rows[0].ok,
      true,
    );
    const health = await fetch(`${smtpControl}/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    assert(health.ok && (await health.json()).ok === true, "SMTP local non disponible");
    // Prevent any external SMTP in M04: dedicated org settings are set below;
    // no platform configuration or shared destination is touched.
  }
  for (const node of [node1, node2]) {
    const response = await fetch(`${node}/api/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    assert(response.ok && (await response.json()).ok === true, `Health KO: ${node}`);
  }
}
async function template(version: string) {
  const r = await pool.query<{ id: string; version: string }>(
    `SELECT t.id,v.version FROM visual_templates t
     JOIN visual_template_versions v ON v.template_id=t.id
     WHERE t.owner_organization_id IS NULL AND t.key='starter'
       AND v.disabled_at IS NULL AND v.version=$1 AND v.mode='web-component'`,
    [version],
  );
  return r.rows[0] ?? null;
}
async function createOrgAndImporter() {
  await tx(async (c) => {
    await c.query("INSERT INTO organizations(id,name) VALUES($1,$2)", [
      org,
      `RECETTE-COMPTE-M01-${run}`,
    ]);
    await c.query(
      `INSERT INTO users(id,email,password_hash,role,must_change_password,is_super_admin,last_active_organization_id)
       VALUES($1,$2,$3,'admin',false,true,$4)`,
      [adminId, email, hashPassword(adminPassword), org],
    );
    await c.query(
      "INSERT INTO organization_members(organization_id,user_id,role) VALUES($1,$2,'admin')",
      [org, adminId],
    );
    if (needsAdmin) {
      await c.query(
        `INSERT INTO users(id,email,password_hash,role,must_change_password,is_super_admin,last_active_organization_id)
       VALUES($1,$2,$3,'admin',false,false,$4)`,
        [recipeAdminId, recipeAdminEmail, hashPassword(recipeAdminPassword), org],
      );
      await c.query(
        "INSERT INTO organization_members(organization_id,user_id,role) VALUES($1,$2,'admin')",
        [org, recipeAdminId],
      );
      await c.query(
        `INSERT INTO organization_email_settings(organization_id,host,port,secure,username,password_enc,from_email,from_name,reply_to,status)
       VALUES($1,'127.0.0.1',$2,false,'','','m04@example.test','M04 local','','active')`,
        [org, smtpPort],
      );
    }
  });
}
async function importTemplates() {
  // Real login proves that node 1 uses the same local database BEFORE any import.
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: adminPassword }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(login.status, 200, "Login de l'importateur local refusé");
  assert.equal(
    (await login.json()).organization?.id,
    org,
    "Organisation du serveur différente de la fixture",
  );
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .find((value) => value?.startsWith("onirtech_session="));
  assert(cookie, "Cookie importateur absent");
  const errors: string[] = [];
  for (const [version, env] of [
    ["1.10.2", "ONIR_ACCOUNT_STARTER_OLD_ARCHIVE"],
    [candidate, "ONIR_ACCOUNT_STARTER_NEW_ARCHIVE"],
  ] as const) {
    try {
      if (!(await template(version))) {
        const archive = required(env);
        const form = new FormData();
        form.set(
          "fichier",
          new Blob([new Uint8Array(readFileSync(archive))], { type: "application/zip" }),
          basename(archive),
        );
        const response: Response = await fetch(`${base}/api/visual-templates/import`, {
          method: "POST",
          headers: { Cookie: cookie },
          body: form,
          redirect: "error",
          signal: AbortSignal.timeout(120000),
        });
        assert.equal(response.status, 201, `Import réel Starter ${version} refusé`);
        console.log(`PASS import HTTP Starter ${version} (201)`);
      } else {
        console.log(`Starter ${version} déjà installé dans la base locale`);
      }
      assert(await template(version), `Version importée absente: ${version}`);
    } catch (e) {
      errors.push(version);
      console.error(
        `FAIL import Starter ${version}:`,
        e instanceof Error ? e.message : "Erreur inconnue",
      );
    }
  }
  return errors;
}
async function disableImporter() {
  // Do not leave a privileged test session/account active even if the import fails.
  await tx(async (c) => {
    await c.query("DELETE FROM sessions WHERE user_id=$1", [adminId]);
    await c.query("UPDATE users SET is_super_admin=false,actif=false WHERE id=$1 AND email=$2", [
      adminId,
      email,
    ]);
  });
}
async function importIframe() {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: recipeAdminEmail, password: recipeAdminPassword }),
    redirect: "error",
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).organization?.id, org);
  const cookie = login.headers
    .getSetCookie()
    .map((v) => (v ?? "").split(";")[0])
    .find((v): v is string => v?.startsWith("onirtech_session=") === true);
  assert(cookie);
  const path = required("ONIR_ACCOUNT_M05_IFRAME_ARCHIVE");
  const form = new FormData();
  form.set(
    "fichier",
    new Blob([new Uint8Array(readFileSync(path))], { type: "application/zip" }),
    basename(path),
  );
  const response = await fetch(`${base}/api/organization/visual-templates/import`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: form,
    redirect: "error",
  });
  assert.equal(response.status, 201, "Import HTTP organisation iframe");
  const { template: t, version: v } = await response.json();
  assert.equal(t.ownerOrganizationId, org);
  assert.equal(v.mode, "iframe");
  console.log("PASS import HTTP organisation iframe (201)");
  return { id: t.id as string, version: v.version as string };
}
async function runBrowser(spec: string, env: NodeJS.ProcessEnv, timeout: number) {
  return new Promise<boolean>((resolve) => {
    const child = spawn(
      "npx",
      ["--no-install", "playwright", "test", spec, "--workers=1", "--retries=0"],
      { env, stdio: "inherit" },
    );
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
    child.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}
async function fixture(label: string, selected: { id: string; version: string } | null) {
  const token = generateLinkToken();
  const marker = `RECETTE-COMPTE-M01-ALICE-${run}-${label}`;
  const actors = await tx(async (c) => {
    const link = (
      await c.query(
        `INSERT INTO chat_links(organization_id,token_hash,type,label,created_by,surface,identification_mode,
        registration_requires_approval,registration_two_factor_required)
       VALUES($1,$2,'standard',$3,$4,'page','registered',false,false) RETURNING id`,
        [org, hashLinkToken(token), `RECETTE-COMPTE-M01-${run}-${label}`, adminId],
      )
    ).rows[0].id;
    await c.query(
      `INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode)
       VALUES($1,'page',true,'registered'),($1,'widget',false,'anonymous')
       ON CONFLICT(link_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,identification_mode=EXCLUDED.identification_mode`,
      [link],
    );
    if (selected) {
      await c.query(
        "INSERT INTO organization_visual_templates(organization_id,template_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [org, selected.id],
      );
    }
    await c.query(
      "UPDATE chat_link_channels SET visual_template_id=$1,visual_template_version=$2 WHERE link_id=$3 AND channel='page'",
      [selected?.id ?? null, selected?.version ?? null, link],
    );
    const config = (
      await c.query(
        `INSERT INTO chatbot_configs(organization_id,chat_link_id,version,mission,system_prompt,reply_max_tokens,information_sources)
       VALUES($1,$2,1,'inform',$3,700,$4::jsonb) RETURNING id`,
        [
          org,
          link,
          "APPLICATION DE RECETTE, aucune utilisation IA.",
          JSON.stringify({ dataSources: { models: {} } }),
        ],
      )
    ).rows[0].id;
    await c.query("UPDATE chat_links SET current_config_id=$1 WHERE id=$2 AND organization_id=$3", [
      config,
      link,
      org,
    ]);
    const fieldName =
      (profileRecipe || (qualificationRecipe && !label.startsWith("legacy-"))) && selected
        ? label === "starter-new"
          ? "alias"
          : "entreprise"
        : null;
    let profileModelId: string | null = null;
    if (fieldName !== null) {
      const key = `m02-${run}-${label}`;
      const fields = [
        { name: "nom", label: "Nom", type: "text", required: true },
        { name: "prenom", label: "Prénom", type: "text", required: false },
        {
          name: fieldName,
          label: fieldName === "alias" ? "Alias" : "Entreprise",
          type: "text",
          required: true,
        },
        { name: "quantite", label: "Quantité", type: "integer", required: true },
        { name: "choix", label: "Choix", type: "multi", options: ["A", "B"], required: false },
        { name: "document", label: "Document", type: "file", required: false },
      ];
      const insertedProfile = await c.query<{ id: string }>(
        "INSERT INTO fiche_collectes(organization_id,key,label,fields) VALUES($1,$2,$3,$4::jsonb) RETURNING id",
        [org, key, "Profil M02", JSON.stringify(fields)],
      );
      profileModelId = insertedProfile.rows[0]?.id ?? null;
      if (profileModelId === null) throw new Error("Modèle de profil non créé");
      await c.query(
        "INSERT INTO fiche_collecte_versions(fiche_collecte_id,version,key,label,fields) VALUES($1,1,$2,$3,$4::jsonb)",
        [profileModelId, key, "Profil M02", JSON.stringify(fields)],
      );
      await c.query(
        "UPDATE chat_links SET profile_model_id=$1 WHERE id=$2 AND organization_id=$3",
        [profileModelId, link, org],
      );
    }
    async function person(name: string) {
      const email = twoFactorRecipe
        ? `${name.toLowerCase()}-${run}@m04.example.test`
        : passwordRecipe
          ? `${name.toLowerCase()}-${run}@m03.example.test`
          : profileRecipe
            ? `${name.toLowerCase()}-${run}@m02.example.test`
            : `${name.toLowerCase()}-${run}-${label}@m01.example.test`;
      const password = twoFactorRecipe
        ? sharedM04Passwords[name as keyof typeof sharedM04Passwords]
        : passwordRecipe
          ? sharedM03Password
          : secret();
      const id = (
        await c.query(
          "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES($1,'physique',$2,$3,$4) RETURNING id",
          [name, email, org, link],
        )
      ).rows[0].id;
      if (fieldName !== null && profileModelId !== null) {
        await c.query(
          "UPDATE app_users SET profile_model_id=$1,profile_model_version=1,profile_data=$2::jsonb WHERE id=$3",
          [
            profileModelId,
            JSON.stringify({
              [fieldName]: `${name}-${label}`,
              quantite: 0,
              choix: ["A"],
              document: "private-storage-reference-m02",
              historical: false,
            }),
            id,
          ],
        );
      }
      await c.query(
        "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
        [org, id, link],
      );
      await c.query(
        "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,$5,now())",
        [id, org, link, email, hashAppUserPassword(password)],
      );
      return { id, email, password };
    }
    const alice = await person("Alice");
    const bob = await person("Bob");
    const conversation = (
      await c.query(
        `INSERT INTO conversations(organization_id,link_id,channel,config_id,app_user_id,visitor_nom,visitor_email,
          identification_mode,access_mode,statut,last_message_at)
       VALUES($1,$2,'page',$3,$4,'Alice',$5,'registered','public','en_cours',now()) RETURNING id`,
        [org, link, config, alice.id, alice.email],
      )
    ).rows[0].id;
    await c.query("INSERT INTO chat_messages(conversation_id,role,content) VALUES($1,'user',$2)", [
      conversation,
      "Message de recette synthétique.",
    ]);
    await c.query(
      "INSERT INTO chat_messages(conversation_id,role,content) VALUES($1,'assistant',$2)",
      [conversation, marker],
    );
    return { alice, bob, fieldName, linkId: link, conversationId: conversation };
  });
  return { ...actors, token, marker };
}
async function main() {
  await preflight();
  await createOrgAndImporter();
  let importErrors: string[] = [];
  try {
    importErrors = await importTemplates();
  } finally {
    await disableImporter();
  }
  const results: string[] = [];
  const iframe = qualificationRecipe ? await importIframe() : null;
  const foreign =
    profileRecipe || passwordRecipe || twoFactorRecipe ? await fixture("other", null) : null;
  for (const [label, version] of [
    ["starter-new", candidate],
    ["starter-old", "1.10.2"],
    ["native", null],
    ...(iframe ? ([["iframe", iframe.version]] as const) : []),
  ] as const) {
    if (version && importErrors.includes(version)) {
      results.push(`${label}: FAIL (import)`);
      continue;
    }
    const selected = label === "iframe" ? iframe : version ? await template(version) : null;
    if (version) assert(selected, `Starter ${version} absent`);
    const f = await fixture(label, selected);
    const env = {
      ...process.env,
      CI: "false",
      E2E_BASE_URL: base,
      ONIR_ACCOUNT_M01:
        profileRecipe || passwordRecipe || twoFactorRecipe || qualificationRecipe ? "0" : "1",
      ONIR_ACCOUNT_M04: twoFactorRecipe ? "1" : "0",
      ONIR_ACCOUNT_M05: qualificationRecipe ? "1" : "0",
      ONIR_ACCOUNT_M05_ADMIN_EMAIL: qualificationRecipe ? recipeAdminEmail : "",
      ONIR_ACCOUNT_M05_ADMIN_PASSWORD: qualificationRecipe ? recipeAdminPassword : "",
      ONIR_ACCOUNT_M05_LINK_ID: f.linkId,
      ONIR_ACCOUNT_M05_EDGE_URL: "",
      ONIR_ACCOUNT_M04_ADMIN_EMAIL: twoFactorRecipe ? recipeAdminEmail : "",
      ONIR_ACCOUNT_M04_ADMIN_PASSWORD: twoFactorRecipe ? recipeAdminPassword : "",
      ONIR_ACCOUNT_M04_LINK_ID: f.linkId,
      ONIR_ACCOUNT_M03: passwordRecipe ? "1" : "0",
      ONIR_ACCOUNT_M02: profileRecipe ? "1" : "0",
      ONIR_ACCOUNT_PROFILE_FIELD: f.fieldName ?? "",
      ONIR_ACCOUNT_OTHER_TOKEN: foreign?.token ?? "",
      ONIR_ACCOUNT_OTHER_EMAIL: foreign?.alice.email ?? "",
      ONIR_ACCOUNT_OTHER_PASSWORD: foreign?.alice.password ?? "",
      ONIR_ACCOUNT_NEW_PASSWORD: passwordRecipe ? secret() : "",
      ONIR_ACCOUNT_VARIANT: label === "iframe" ? "iframe" : version ? "starter" : "native",
      ONIR_ACCOUNT_EXPECT_STARTER_VERSION: version ?? "native",
      ONIR_ACCOUNT_NODE1: node1,
      ONIR_ACCOUNT_NODE2: node2,
      ONIR_ACCOUNT_TOKEN: f.token,
      ONIR_ACCOUNT_ALICE_EMAIL: f.alice.email,
      ONIR_ACCOUNT_ALICE_PASSWORD: f.alice.password,
      ONIR_ACCOUNT_BOB_EMAIL: f.bob.email,
      ONIR_ACCOUNT_BOB_PASSWORD: f.bob.password,
      ONIR_ACCOUNT_ALICE_MARKER: f.marker,
    };
    // Prevent accidental standalone or remote Basic Auth settings from prior runs.
    for (const key of [
      "ONIR_ACCOUNT_PUBLIC_URL",
      "ONIR_ACCOUNT_BASIC_USER",
      "ONIR_ACCOUNT_BASIC_PASSWORD",
      "ONIR_ACCOUNT_M01_DB_URL",
      "DATABASE_MIGRATION_URL",
      "PLATFORM_DATABASE_URL",
      "DATABASE_URL",
    ])
      delete (env as Record<string, string | undefined>)[key];
    console.log(`\n--- ${label}: Playwright réel ---`);
    if (qualificationRecipe) {
      // Real import + real HTTP API. Local edge mapping/storage are fixtures;
      // the assembled artifact and edge proxy are production code.
      const { startAccountM05Edge } = await import("./account-m05-edge-local");
      const edge = selected
        ? await startAccountM05Edge({
            pool,
            org,
            linkId: f.linkId,
            token: f.token,
            apiOrigin: base,
          })
        : null;
      try {
        env.ONIR_ACCOUNT_M05_EDGE_URL = edge?.url ?? "";
        const ok = await runBrowser("tests/e2e/registered-account-m05.spec.ts", env, 300000);
        results.push(`${label}: ${ok ? "PASS" : "FAIL"}`);
      } finally {
        await edge?.close();
      }
      continue;
    }
    const result = spawnSync(
      "npx",
      [
        "--no-install",
        "playwright",
        "test",
        twoFactorRecipe
          ? "tests/e2e/registered-account-m04.spec.ts"
          : passwordRecipe
            ? "tests/e2e/registered-account-m03.spec.ts"
            : profileRecipe
              ? "tests/e2e/registered-account-m02.spec.ts"
              : "tests/e2e/registered-account-m01.spec.ts",
        "--workers=1",
        "--retries=0",
      ],
      { env, stdio: "inherit", timeout: twoFactorRecipe ? 300000 : 240000 },
    );
    let ok = result.status === 0 && !result.error;
    if (profileRecipe && f.fieldName !== null) {
      const persisted = (
        await pool.query("SELECT profile_data FROM app_users WHERE organization_id=$1 AND id=$2", [
          org,
          f.alice.id,
        ])
      ).rows[0]?.profile_data;
      const preserved =
        persisted?.historical === false && persisted?.document === "private-storage-reference-m02";
      console.log(`${label}: historical false + document readonly conservés = ${preserved}`);
      ok = ok && preserved;
    }
    if (passwordRecipe) {
      const row = (
        await pool.query(
          `SELECT c.credential_version,(SELECT count(*)::int FROM app_user_sessions s
            WHERE s.app_user_id=c.app_user_id AND s.credential_version=1 AND s.revoked_at IS NULL) AS old_sessions
            FROM app_user_credentials c WHERE c.app_user_id=$1`,
          [f.alice.id],
        )
      ).rows[0];
      const other = (
        await pool.query(
          "SELECT credential_version FROM app_user_credentials WHERE app_user_id=$1",
          [foreign?.alice.id],
        )
      ).rows[0];
      const proven =
        row?.credential_version === 2 && row?.old_sessions === 0 && other?.credential_version === 1;
      console.log(
        `${label}: version avancée, anciennes sessions révoquées, compte autre application inchangé = ${proven}`,
      );
      ok = ok && proven;
    }
    if (twoFactorRecipe) {
      const row = (
        await pool.query(
          "SELECT personal_two_factor,credential_version FROM app_user_credentials WHERE app_user_id=$1",
          [f.alice.id],
        )
      ).rows[0];
      const other = (
        await pool.query(
          "SELECT personal_two_factor,credential_version FROM app_user_credentials WHERE app_user_id=$1",
          [foreign?.alice.id],
        )
      ).rows[0];
      const proven =
        row?.personal_two_factor === (version !== "1.14.0") &&
        row?.credential_version >= (version === "1.14.0" ? 4 : 3) &&
        other?.personal_two_factor === false &&
        other?.credential_version === 1;
      console.log(`${label}: préférence conservée et autre application intacte = ${proven}`);
      ok = ok && proven;
    }
    results.push(`${label}: ${ok ? "PASS" : "FAIL"}`);
  }
  if (qualificationRecipe) {
    for (const mode of ["contact", "otp", "anonymous"] as const) {
      const f = await fixture(`legacy-${mode}`, await template(candidate));
      // Keep a synthetic registered-era history on this same link to prove
      // that a non-registered consumer never resumes it (same email).
      await tx(async (c) => {
        await c.query("UPDATE chat_links SET identification_mode=$1 WHERE id=$2", [mode, f.linkId]);
        await c.query(
          "UPDATE chat_link_channels SET identification_mode=$1 WHERE link_id=$2 AND channel='page'",
          [mode, f.linkId],
        );
      });
      const env = {
        ...process.env,
        CI: "false",
        E2E_BASE_URL: base,
        ONIR_ACCOUNT_M05_LEGACY: "1",
        ONIR_ACCOUNT_M05_LEGACY_MODE: mode,
        ONIR_ACCOUNT_TOKEN: f.token,
        ONIR_ACCOUNT_ALICE_EMAIL: f.alice.email,
        ONIR_ACCOUNT_ALICE_MARKER: f.marker,
        ONIR_ACCOUNT_M05_OLD_CONVERSATION: f.conversationId,
      };
      for (const key of [
        "ONIR_ACCOUNT_M01_DB_URL",
        "DATABASE_MIGRATION_URL",
        "PLATFORM_DATABASE_URL",
        "DATABASE_URL",
      ])
        delete (env as Record<string, string | undefined>)[key];
      const ok = await runBrowser("tests/e2e/registered-account-m05-legacy.spec.ts", env, 120000);
      results.push(`legacy-${mode}: ${ok ? "PASS" : "FAIL"}`);
    }
  }
  console.log(`\n${results.join("\n")}`);
  console.log(`Organisation locale de recette conservée: ${org}; importateur désactivé.`);
  if (results.some((r) => r.includes("FAIL"))) process.exitCode = 1;
}
main()
  .catch((e: unknown) => {
    // No URL, token, password or DB error detail in the terminal.
    console.error("M01 interrompu:", e instanceof Error ? e.message : "Erreur inconnue");
    process.exitCode = 1;
  })
  .finally(async () => {
    if (needsAdmin) {
      await pool
        .query("DELETE FROM sessions WHERE user_id=$1", [recipeAdminId])
        .catch(() => undefined);
      await pool
        .query("UPDATE users SET actif=false WHERE id=$1", [recipeAdminId])
        .catch(() => undefined);
    }
    await pool.end();
  });
