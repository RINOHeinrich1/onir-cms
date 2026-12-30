// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProjectCreationWizard } from "@/components/project-creation/ProjectCreationWizard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

it("conserve la demande et sa clé après perte réseau, puis autorise une nouvelle analyse sur refus définitif", async () => {
  const div = document.createElement("div");
  document.body.appendChild(div);
  const root = createRoot(div);
  const posts: { key: string; payload: Record<string, unknown> }[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ flows: [] });
    posts.push({
      key: new Headers(init.headers).get("idempotency-key") ?? "",
      payload: JSON.parse(String(init.body)),
    });
    if (posts.length === 2)
      return Response.json(
        { code: "invalid_project_framing", error: "Une nouvelle analyse consommera des tokens." },
        { status: 502 },
      );
    throw new Error("Perte réseau");
  });
  try {
    await act(async () =>
      root.render(createElement(ProjectCreationWizard, { initialFlowId: null })),
    );
    const text = div.querySelector("textarea");
    const submit = div.querySelector<HTMLButtonElement>("button[type=submit]");
    const consent = div.querySelector<HTMLInputElement>("input[type=checkbox]");
    if (!text || !submit || !consent) throw new Error("Formulaire incomplet");
    expect(consent.checked).toBe(false);
    const enter = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
          text,
          value,
        );
        text.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await enter("landingPage pour mécanicien");
    await act(async () => submit.click());
    expect(posts[0]?.payload.useExistingResources).toBe(false);
    await act(async () => submit.click());
    expect(posts[0]?.key).toBeTruthy();
    expect(posts[1]?.key).toEqual(posts[0]?.key);
    expect(text.value).toBe("landingPage pour mécanicien");
    expect(submit.textContent).toContain("Relancer");
    expect(div.textContent).toContain("tokens");
    expect(posts).toHaveLength(2);
    await act(async () => submit.click());
    expect(posts[2]?.key).not.toBe(posts[1]?.key);
    await enter("Un site de garage à Tana");
    await act(async () => submit.click());
    expect(posts[3]?.key).not.toBe(posts[2]?.key);
    await act(async () => consent.click());
    await act(async () => submit.click());
    expect(posts[4]?.key).not.toBe(posts[3]?.key);
    expect(posts[4]?.payload.useExistingResources).toBe(true);
  } finally {
    await act(async () => root.unmount());
    div.remove();
    vi.unstubAllGlobals();
  }
});
