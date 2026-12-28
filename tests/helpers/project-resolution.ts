import rich from "../../docs/examples/project-bundle-registered-owner-view-v1.json";

/** A portable fixture, not a deployed project. No data, accounts or secrets. */
export function resolutionFixture(key = "catalog-test") {
  const bundle = structuredClone(rich);
  const s = bundle.spec;
  s.dependencies.templates[0] = {
    ref: "starter-ui",
    publisherId: "onirtech",
    key,
    version: "1.0.0",
  };
  Object.assign(s.project.channels.page, {
    identificationMode: "anonymous",
    privacyRef: null,
    params: { title: "Bienvenue" },
  });
  Object.assign(s.project.registration, {
    approvalRequired: false,
    twoFactorRequired: false,
    profileModelRef: null,
  });
  s.project.config.mission = "inform";
  s.project.config.fiches = [];
  s.project.config.informationSources.dataSources.models =
    {} as typeof s.project.config.informationSources.dataSources.models;
  s.project.legacySources.flags.connaissances = false;
  s.project.legacySources.connaissances.enabled = false;
  s.project.legacySources.connaissances.selection.refs = [];
  for (const key of [
    "models",
    "modelVersions",
    "privacyPolicies",
    "assets",
    "recordReferences",
    "secrets",
    "sourceResources",
  ] as const)
    s.dependencies[key] = [];
  s.records = [];
  s.bindings = [];
  s.webhooks = [];
  s.businessViews = [];
  s.attachments = [];
  return bundle;
}
