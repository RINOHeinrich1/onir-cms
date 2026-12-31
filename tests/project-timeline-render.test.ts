// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProjectTimeline, useProjectTimeline } from "@/components/project-creation/ProjectTimeline";

it("montre le suivi avant le résultat, conserve les livrables et les efface au nouveau parcours", async () => {
  const div = document.createElement("div");
  document.body.appendChild(div);
  const root = createRoot(div);
  let timeline: ReturnType<typeof useProjectTimeline>;
  function Panel() {
    timeline = useProjectTimeline();
    return createElement(ProjectTimeline, { runs: timeline.runs });
  }
  const encoder = new TextEncoder();
  let send: (e: string, v: unknown) => void;
  let close: () => void;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      send = (e, v) =>
        controller.enqueue(encoder.encode(`event: ${e}\ndata: ${JSON.stringify(v)}\n\n`));
      close = () => controller.close();
    },
  });
  const post = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(stream, { headers: { "Content-Type": "text/event-stream" } }),
  );
  vi.stubGlobal("fetch", post);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () => root.render(createElement(Panel)));
    let result: Promise<Response>;
    await act(async () => {
      result = timeline.tracked("compose", "/compose", { method: "POST" });
      send("trace", { stage: "generation", seq: 1, elapsedMs: 1, attempt: 1, limit: 1 });
    });
    expect(div.querySelector('[role="status"]')?.textContent).toContain("par l’IA");
    expect(div.textContent).not.toContain("Ventes mensuelles");
    const details = div.querySelector("details");
    if (!details) throw Error("Panneau absent");
    details.open = true;
    await act(async () => {
      send("trace", { stage: "assembled", seq: 2, elapsedMs: 101, metrics: { views: 1 } });
      send("trace", { stage: "done", seq: 3, elapsedMs: 111, tone: "ok" });
      send("result", {
        status: 200,
        body: {
          composition: {
            rendering: "native",
            ready: true,
            resources: {
              models: ["Produits"],
              reusedModels: ["Produits"],
              views: ["Ventes mensuelles"],
            },
            blockers: [],
          },
          stateToken: "masque",
        },
      });
      close();
      expect(await (await result).json()).toMatchObject({ stateToken: "masque" });
    });
    expect(details.open).toBe(true);
    expect(div.textContent).toContain("Réutilisation prévue · Produits");
    expect(div.textContent).toContain("Ventes mensuelles");
    expect(div.textContent).toContain("La création reste à confirmer");
    expect(div.textContent).not.toContain("masque");
    expect(post).toHaveBeenCalledTimes(1);
    expect(new Headers(post.mock.calls[0]?.[1].headers).get("accept")).toBe("text/event-stream");
    await act(async () => timeline.reset());
    expect(div.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    div.remove();
    vi.unstubAllGlobals();
  }
});
