import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { renderIframeFrame } from "@/infrastructure/templates/iframe-frame";

describe("renderIframeFrame", () => {
  it("génère un document hôte avec pont data/actions", () => {
    const html = renderIframeFrame({
      title: "Template",
      entry: "dist/index.js",
      integrity: "sha256-abc",
      element: "onirtech-template-test",
      versionRoot: "/api/template-assets/tpl-1/1.0.0/",
    });
    expect(html).toContain('<base href="/api/template-assets/tpl-1/1.0.0/dist/">');
    expect(html).toContain('src="index.js"');
    expect(html).toContain('integrity="sha256-abc"');
    expect(html).toContain("loadData");
    expect(html).toContain("onirtech-template-test");
    expect(html).toContain("dataResult");
    expect(html).toContain("fragmentTarget");
    expect(html).toContain("scrollIntoView");
    expect(html).toContain("composedPath");
  });

  it("demande la déconnexion au parent sans déclarer de succès avant démontage", async () => {
    const html = renderIframeFrame({
      title: "M05",
      entry: "index.js",
      integrity: "",
      element: "onirtech-template-test",
      versionRoot: "/template/",
    });
    const body = html.match(/logoutAppUser\(\) \{[^\n]+\}/)?.[0];
    expect(body).toBeDefined();
    const sent: unknown[] = [];
    const bridge = runInNewContext(`({${body}})`, {
      send: (...args: unknown[]) => sent.push(args),
    });
    let settled = false;
    void bridge.logoutAppUser().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(sent).toEqual([["logoutAppUser"]]);
    expect(settled).toBe(false);
  });

  it("échappe le titre et les attributs", () => {
    const html = renderIframeFrame({
      title: '<script>alert("x")</script>',
      entry: "index.js",
      integrity: "sha256-abc",
      element: "onirtech-template-test",
      versionRoot: "/api/template-assets/tpl-1/1.0.0/",
    });
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).toContain("&lt;script&gt;alert");
  });
});
