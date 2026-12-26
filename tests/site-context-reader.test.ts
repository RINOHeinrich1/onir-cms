import { describe, expect, it } from "vitest";
import { extractPage } from "@/infrastructure/web/site-context-reader";

describe("extractPage — compatibilité parseur HTML", () => {
  it("exclut les liens des sous-arbres ignorés (script, style, noscript, template, svg, canvas)", () => {
    const { page, links } = extractPage(
      `<html>
        <head>
          <title>Page</title>
          <svg><title>Titre SVG ignoré</title><a href="/svg-title-link">x</a></svg>
        </head>
        <body>
          <a href="/ok">OK</a>
          <script><a href="/script-link">x</a></script>
          <style><a href="/style-link">x</a></style>
          <noscript><a href="/noscript-link">x</a></noscript>
          <template><a href="/template-link">x</a></template>
          <svg><a href="/svg-link">x</a><title>SVG ignoré</title></svg>
          <canvas><a href="/canvas-link">x</a></canvas>
          <a href="https://example.com/absolu">Absolu</a>
        </body>
      </html>`,
      "https://example.com/page",
    );

    expect(links).toEqual(["https://example.com/ok", "https://example.com/absolu"]);
    expect(page.title).toBe("Page");
    expect(page.text).not.toContain("SVG ignoré");
    expect(page.text).not.toContain("/script-link");
  });

  it("reconnaît le token stylesheet sans tenir compte de la casse", () => {
    const { stylesheets } = extractPage(
      `<html><head>
        <link rel="StyleSheet" href="/styles/main.css">
        <link rel="alternate StyleSheet" href="https://cdn.example.com/theme.css">
        <link rel="STYLESHEET" href="/styles/upper.css">
        <link rel="stylesheetish" href="/styles/not-css.css">
        <link rel="alternate" href="/styles/not-rel.css">
      </head><body></body></html>`,
      "https://example.com/page",
    );

    expect(stylesheets).toEqual([
      "https://example.com/styles/main.css",
      "https://cdn.example.com/theme.css",
      "https://example.com/styles/upper.css",
    ]);
  });
});
