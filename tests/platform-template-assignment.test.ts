import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as platformPool from "@/infrastructure/db/pool";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";

afterEach(() => vi.restoreAllMocks());
function setup(filtered: boolean | undefined, ids: string[] = []) {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: filtered === undefined ? [] : [{ filtered }] })
    .mockResolvedValueOnce({ rows: ids.map((id) => ({ id })) });
  const end = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(platformPool, "getPlatformPool").mockReturnValue({ query, end } as unknown as Pool);
  const runtimeQuery = vi.fn().mockResolvedValue({ rows: [] });
  const repo = pgVisualTemplateRepository({ query: runtimeQuery, connect: vi.fn() });
  return { repo, query, end, runtimeQuery };
}
describe("platform default assignment must not mistake RLS for an empty inventory", () => {
  it.each([true, undefined])(
    "rejects filtered or unverifiable organizations reader (%s)",
    async (filtered) => {
      const s = setup(filtered);
      await expect(s.repo.assignToAllOrganizations("template")).rejects.toThrow(
        "unfiltered organizations reader",
      );
      expect(s.query).toHaveBeenCalledTimes(1);
      expect(s.end).toHaveBeenCalledOnce();
      expect(s.runtimeQuery).not.toHaveBeenCalled();
    },
  );
  it("legitimate empty inventory is allowed", async () => {
    const s = setup(false);
    await s.repo.assignToAllOrganizations("template");
    expect(s.query).toHaveBeenCalledTimes(2);
    expect(s.end).toHaveBeenCalledOnce();
    expect(s.runtimeQuery).not.toHaveBeenCalled();
  });
  it("unfiltered reader enumerates all organizations, existing runtime insertion unchanged", async () => {
    const s = setup(false, ["a", "b"]);
    await s.repo.assignToAllOrganizations("template");
    expect(s.runtimeQuery).toHaveBeenCalledWith(expect.stringContaining("unnest"), [
      "template",
      "platform_default",
      ["a", "b"],
    ]);
    expect(s.end).toHaveBeenCalledOnce();
  });
});
