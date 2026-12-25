#!/usr/bin/env node
// Hôte simulé (harness) — implémente le CÔTÉ HÔTE du contrat `onirtech.template-host.v1`
// avec des DONNÉES MOCK. AUCUNE connexion à un dashboard, une base, une API ou un
// secret : le développement d'un template est 100 % hors-ligne.
//
// Usage : node harness/host.mjs [--dir <dossier-du-template>] [--port 4500]

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
// `--dir` est relatif au répertoire courant (projet généré : `--dir .` depuis
// sa racine). Sans option, on sert le template de référence du kit.
const dirArg = opt("--dir", null);
const templateDir = dirArg
  ? resolve(process.cwd(), dirArg)
  : resolve(__dirname, "..", "template");
const port = Number(opt("--port", "4500"));

/**
 * Construit `ctx.params` : défauts du manifeste, puis surcharge par les valeurs
 * de la query string (`?titre=…`). Les clés non déclarées sont ignorées et les
 * valeurs sont coercées selon le type du paramètre (ADR-0024 §5.3).
 */
function buildParams(manifest, overrides = {}) {
  const declared = Array.isArray(manifest.params) ? manifest.params : [];
  const params = Object.fromEntries(declared.map((param) => [param.key, param.default]));
  for (const param of declared) {
    const raw = overrides[param.key];
    if (raw === undefined) continue;
    switch (param.type) {
      case "number": {
        const value = Number(raw);
        if (Number.isFinite(value)) params[param.key] = value;
        break;
      }
      case "boolean":
        params[param.key] = raw === "1" || raw === "true";
        break;
      case "select":
        if ((param.options ?? []).some((option) => option.value === raw)) {
          params[param.key] = raw;
        }
        break;
      default:
        params[param.key] = raw;
        break;
    }
  }
  return params;
}

const MIME = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".html": "text/html",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function hostPage(manifest, opts = {}) {
  const startChat = opts.phase === "chat";
  const consent = opts.consent === false
    ? null
    : { texte: "J'accepte la politique de confidentialité", lien: "https://example.com/confidentialite" };
  const ctx = {
    host: { protocol: "onirtech.template-host.v1", version: 1 },
    surface: "page",
    link: { type: "standard", label: "Campagne (mock)", userStateEnabled: false },
    locale: "fr",
    brand: { name: "ONIRTECH (mock)", logoUrl: null },
    theme: { primary: "#023777" },
    consent,
    capabilities: manifest.capabilities,
    params: buildParams(manifest, opts.params),
    state: {
      phase: startChat ? "chat" : opts.registered ? "auth" : "identity",
      ...(opts.registered ? {
        account: { mode: "registered", authenticated: startChat, profileAvailable: startChat && (manifest.capabilities ?? []).includes("accountProfile"), securityAvailable: startChat && (manifest.capabilities ?? []).includes("accountSecurity") },
        ...(startChat ? {} : { auth:{step:"login",email:null,message:null,error:null,twoFactorRequired:false,registrationRequiresApproval:false} })
      } : {}),
      status: "en_cours",
      messages: startChat
        ? [{ id: "m0", role: "assistant", content: "Bonjour ! (phase « chat » au chargement — sas sauté)", medias: [], at: new Date().toISOString() }]
        : [],
      typing: false,
    },
    resources: {
      media: (manifest.capabilities ?? []).includes("media") ? {
        photos: [
          { id: "p1", libelle: "Façade de l'entreprise", url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='560'%3E%3Crect width='800' height='560' fill='%23023777'/%3E%3Ctext x='40' y='300' fill='white' font-size='46' font-family='sans-serif'%3Ep1%3C/text%3E%3C/svg%3E" },
          { id: "p2", libelle: "Équipe en réunion", url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='560'%3E%3Crect width='800' height='560' fill='%23b45309'/%3E%3Ctext x='40' y='300' fill='white' font-size='46' font-family='sans-serif'%3Ep2%3C/text%3E%3C/svg%3E" },
          { id: "p3", libelle: "Salle de production", url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='560'%3E%3Crect width='800' height='560' fill='%23065f46'/%3E%3Ctext x='40' y='300' fill='white' font-size='46' font-family='sans-serif'%3Ep3%3C/text%3E%3C/svg%3E" },
          { id: "p4", libelle: "Livraison / logistique", url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='560'%3E%3Crect width='800' height='560' fill='%237c3aed'/%3E%3Ctext x='40' y='300' fill='white' font-size='46' font-family='sans-serif'%3Ep4%3C/text%3E%3C/svg%3E" },
        ],
        liens: [{ id: "l1", libelle: "Documentation (mock)", url: "https://example.com/doc" }],
      } : { photos: [], liens: [] },
      modelForm: [
        { name: "sujet", label: "Sujet", type: "text", required: true },
        ...(opts.modelFile === true ? [{ name: "piece", label: "Pièce", type: "file", required: false }] : []),
      ],
    },
  };
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Harness — ${manifest.id}</title>
<script type="importmap">
  { "imports": { "@onirtech/template-sdk": "/sdk/index.js" } }
</script>
<style>
  #mock-banner{position:fixed;inset:0 auto auto 0;width:100%;background:#FCAD28;color:#111;
    font:600 13px system-ui;padding:.35rem 1rem;text-align:center;z-index:99999}
  body{margin:0;padding-top:2rem;font-family:system-ui;background:#f8fafc}
</style></head><body>
<div id="mock-banner">HARNESS / MOCK — aucune connexion (les actions sont simulées)</div>
<div id="host"></div>
<script type="module">
  const manifest = ${JSON.stringify(manifest)};
  const ctx = ${JSON.stringify(ctx)};
  const optsRegistered = ${JSON.stringify(Boolean(opts.registered))};
  const clone = (v) => JSON.parse(JSON.stringify(v));
  // Fixture générique sans réseau externe. Le jeton est fictif et local au harness.
  const mockSources = [{ id: "mock-fiche", modelKey: "exemple", label: "Fiche de démonstration", fields: [
    { key: "nom", label: "Nom", type: "text", value: "Exemple de source" },
    { key: "illustration", label: "Illustration", type: "image", value: "/api/chat/source-resource?t=mock-image", mime: "image/png" }
  ] }];
  const NL = String.fromCharCode(10);
  const LONG_REPLY = ["Voici un compte rendu détaillé, volontairement long, destiné à vérifier la pagination du dialogue : la bulle garde une hauteur fixe et le texte se feuillette avec les flèches.", "Le premier constat porte sur la lisibilité. Sur un écran de bureau, une page d'une dizaine de lignes reste confortable, à condition de conserver une largeur de colonne mesurée et une interligne généreuse. Tasser davantage le texte se paie immédiatement en fatigue visuelle.", "Le deuxième constat concerne le rythme de lecture. Une révélation caractère par caractère produit une sensation de frappe naturelle ; les pauses après la ponctuation forte marquent les respirations sans ralentir exagérément le propos.", "Le troisième constat touche à la navigation. Lorsqu'un message dépasse la page, un marqueur de continuation en tête de la page suivante et un marqueur de troncature en pied de la page précédente remplissent cette fonction, sans jamais afficher de barre de défilement.", "Le quatrième constat est technique. La pagination est mesurée dans le DOM réel, puis découpée au mot : on ne devine pas un nombre de caractères, on observe la boîte de rendu. Cela évite les débordements silencieux et les lignes orphelines.", "Le cinquième constat porte sur l'accessibilité. La bulle animée reste masquée aux lecteurs d'écran, tandis qu'un miroir en direct annonce le texte complet de la page affichée. La navigation au clavier reprend les flèches gauche et droite, sans piéger le focus."].join(NL + NL)
    + NL + NL + ["Largeur mesurée dans le DOM", "Découpe au mot, sans couper un mot en deux", "Marqueurs de continuation en tête et en pied", "Aucun défilement interne"].map((t) => "- " + t).join(NL) + NL;
  const listeners = new Map();
  const emit = (e, p) => (listeners.get(e) || new Set()).forEach((cb) => cb(p));

  // Compte de démonstration en mémoire uniquement, sans réseau.
  let mockProfile = { nom:"Exemple", prenom:"Profil", email:"profil@example.test", revision:"0".repeat(64), modelVersion:null, fields:[] };
  const mockProfileAvailable = () => ctx.state.account?.authenticated === true && ctx.state.account?.profileAvailable === true;
  const mockProfileError = () => ({status:"error",code:"ACCOUNT_UNAVAILABLE",message:"Profil mock indisponible"});
  const actions = {
    // Opt-in mock account only; no HTTP and no credential persistence.
    loginAppUser: async () => {
      if (!optsRegistered) return {step:"login"};
      ctx.state.account={mode:"registered",authenticated:true,profileAvailable:(manifest.capabilities??[]).includes("accountProfile"),securityAvailable:(manifest.capabilities??[]).includes("accountSecurity")};
      ctx.state.phase="chat";
      ctx.state.messages=[{id:"mock-account",role:"assistant",content:"Compte de démonstration",medias:[],at:new Date().toISOString()}];
      render(); return {step:"authenticated"};
    },
    resendAuthOtp: async () => {
      if (ctx.state.auth) ctx.state.auth={...ctx.state.auth,challengeId:"mock-resent",message:"Code simulé (aucun email envoyé)"};
      emit("state",ctx.state);
    },
    openAccountSecurity: () => {
      if (ctx.state.account?.authenticated !== true || ctx.state.account?.securityAvailable !== true) return;
      const modal = document.createElement("dialog");
      const title = document.createElement("h2"); title.textContent = "Sécurité du compte (mock)";
      const note = document.createElement("p"); note.textContent = "Simulation uniquement. Ne saisissez aucun mot de passe réel.";
      const change = document.createElement("button"); change.textContent = "Simuler un changement de mot de passe";
      change.onclick = () => { modal.close(); actions.logoutAppUser(); };
      const twoFactor = document.createElement("button"); twoFactor.textContent = "Simuler une modification 2FA";
      twoFactor.onclick = () => { modal.close(); actions.logoutAppUser(); };
      const close = document.createElement("button"); close.textContent = "Fermer"; close.onclick = () => modal.close();
      modal.onclose = () => modal.remove(); modal.append(title,note,change,twoFactor,close); document.body.append(modal); modal.showModal();
    },
    loadAccountProfile: async () => mockProfileAvailable() ? {status:"ok",profile:clone(mockProfile)} : mockProfileError(),
    updateAccountProfile: async (patch) => {
      if (!mockProfileAvailable() || patch?.revision !== mockProfile.revision) return mockProfileError();
      mockProfile = {...mockProfile, ...(typeof patch.nom === "string" && patch.nom.trim() ? {nom:patch.nom} : {}),
        ...(typeof patch.prenom === "string" ? {prenom:patch.prenom} : {})};
      return {status:"ok",profile:clone(mockProfile)};
    },
    openAccountProfile: () => {
      if (!mockProfileAvailable()) return;
      const modal = document.createElement("dialog");
      const form = document.createElement("form");
      const title = document.createElement("h2"); title.textContent = "Mon profil (mock)";
      form.append(title);
      const names = [["Nom","nom"],["Prénom","prenom"],["Email de connexion","email"]];
      const inputs = {};
      for (const [label,key] of names) {
        const line = document.createElement("label");
        line.style.display = "block"; line.textContent = label + " ";
        const input = document.createElement("input"); input.value = mockProfile[key];
        input.readOnly = key === "email"; inputs[key] = input; line.append(input); form.append(line);
      }
      const save = document.createElement("button"); save.textContent = "Enregistrer";
      const close = document.createElement("button"); close.type = "button"; close.textContent = "Fermer";
      close.onclick = () => modal.close();
      form.onsubmit = async (event) => { event.preventDefault(); await actions.updateAccountProfile({revision:mockProfile.revision,nom:inputs.nom.value,prenom:inputs.prenom.value}); modal.close(); };
      modal.onclose = () => modal.remove(); form.append(save,close); modal.append(form); document.body.append(modal); modal.showModal();
    },
    logoutAppUser: async () => {
      if (ctx.state.account?.authenticated !== true) return;
      ctx.state.account = {mode:"registered",authenticated:false,profileAvailable:false,securityAvailable:false};
      ctx.state.messages = []; ctx.state.phase = "auth";
      ctx.state.auth={step:"login",email:null,message:null,error:null,twoFactorRequired:false,registrationRequiresApproval:false};
      mockProfile={nom:"Exemple",prenom:"Profil",email:"profil@example.test",revision:"0".repeat(64),modelVersion:null,fields:[]};
      render();
    },
    submitIdentity: (data) => {
      ctx.state.phase = "chat";
      ctx.state.messages = [
        { id: "m1", role: "assistant", content: "Bonjour " + data.nom + " ! Parlez-moi de votre projet.", medias: [], at: new Date().toISOString() },
      ];
      render();
    },
    sendMessage: (content) => {
      ctx.state.messages.push({ id: "u" + Date.now(), role: "user", content, medias: [], at: new Date().toISOString() });
      ctx.state.typing = true;
      render();
      setTimeout(() => {
        ctx.state.typing = false;
        const reply = content.trim().startsWith("/long") ? LONG_REPLY : "(mock) Merci, noté : « " + content + " ».";
        ctx.state.messages.push({ id: "a" + Date.now(), role: "assistant", content: reply, medias: ctx.resources.media.photos.slice(0, 1), ...((ctx.capabilities ?? []).includes("media") ? {} : { sources: clone(mockSources) }), at: new Date().toISOString() });
        render();
      }, 600);
    },
    finish: () => { window.__finished = (window.__finished || 0) + 1; ctx.state.status = "finalisee"; render(); },
    request: async (cap) => (cap === "media" ? ctx.resources.media : cap === "modelForm" ? ctx.resources.modelForm : ctx.theme),
    openMedia: (url) => window.open(url, "_blank", "noopener"),
    resize: () => {},
  };
  const on = (event, cb) => { const s = listeners.get(event) || new Set(); s.add(cb); listeners.set(event, s); return () => s.delete(cb); };
  const fixtures = ${JSON.stringify(opts.data ?? {})};
  const data = {
    load: async (contract, options) => {
      const entry = fixtures[contract];
      const value = entry && typeof entry === "object" && Object.hasOwn(entry, "default") ? entry.default : entry;
      if (value === undefined) {
        return { status: "error", code: "DATA_UNBOUND", message: "Aucune fixture pour " + contract };
      }
      return {
        status: "ok",
        data: value,
        meta: { cached: false, generatedAt: new Date().toISOString(), revision: 1, truncated: false },
      };
    },
  };
  const live = () => ({ ...clone(ctx), actions, on, data });

  await import("/template/" + manifest.ui.entry.replace(/^\\.\\//, ""));
  const host = document.getElementById("host");
  let element = document.querySelector(manifest.ui.element);
  function render() {
    if (!element) { element = document.createElement(manifest.ui.element); host.replaceChildren(element); }
    element.onirtechContext = live();
    emit("state", ctx.state);
  }
  // Hook dev/CI : re-cible l'élément après un re-montage (scénario remount).
  window.__hostRender = () => {
    element = document.querySelector(manifest.ui.element);
    render();
  };
  render();
</script></body></html>`;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/") {
      const manifest = JSON.parse(await readFile(join(templateDir, "onirtech.template.json"), "utf8"));
      // Surcharge des paramètres déclarés via la query string (`?titre=…`).
      const params = {};
      for (const param of Array.isArray(manifest.params) ? manifest.params : []) {
        const value = url.searchParams.get(param.key);
        if (value !== null) params[param.key] = value;
      }
      let fixtures = {};
      try {
        fixtures = JSON.parse(await readFile(join(templateDir, "harness-data.json"), "utf8"));
      } catch {
        // Pas de fixtures : `ctx.data.load` renvoie DATA_UNBOUND.
      }
      const opts = {
        phase: url.searchParams.get("phase") || "identity",
        registered: url.searchParams.get("registered") === "1",
        consent: url.searchParams.get("consent") !== "0",
        modelFile: url.searchParams.get("modelFile") === "1",
        params,
        data: fixtures,
      };
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(hostPage(manifest, opts));
      return;
    }
    // Ressource de démonstration locale ; aucune signature réelle ni accès au CMS.
    if (url.pathname === "/api/chat/source-resource" && url.searchParams.get("t") === "mock-image") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v3sAAAAASUVORK5CYII=", "base64"));
      return;
    }
    // SDK copié dans `node_modules` du projet : le stack vanilla (sans build)
    // importe `@onirtech/template-sdk` via l'import map ci-dessus.
    if (url.pathname === "/sdk/index.js") {
      try {
        const file = join(
          templateDir,
          "node_modules",
          "@onirtech",
          "template-sdk",
          "dist",
          "index.js",
        );
        const data = await readFile(file);
        res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
        res.end(data);
      } catch {
        res
          .writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
          .end("SDK non installé : lancez « npm install » dans le projet.");
      }
      return;
    }
    if (url.pathname.startsWith("/template/")) {
      const rel = normalize(url.pathname.slice("/template/".length));
      if (rel.startsWith("..")) {
        res.writeHead(400).end("bad path");
        return;
      }
      const file = join(templateDir, rel);
      const data = await readFile(file);
      res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
      res.end(data);
      return;
    }
    res.writeHead(404).end("not found");
  } catch {
    res.writeHead(500).end("error");
  }
});

server.listen(port, "127.0.0.1", () => {
  const actual = server.address();
  console.log(`Harness (hôte simulé) — http://127.0.0.1:${actual.port}`);
  console.log(`Template : ${templateDir}`);
  console.log("MOCK / aucune connexion à la prod.");
});
