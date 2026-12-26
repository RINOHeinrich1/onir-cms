// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessViewVisualization } from "@/components/business-views/BusinessViewVisualization";

const columns = [
  { key: "category", type: "text" },
  { key: "total", type: "number" },
];

// The same mounted component must reconcile every result, including identical
// records. No SQL DISTINCT, deduplication or remount of the component is allowed.
const revisions = [
  {
    rows: [
      ["A", 10],
      ["A", 10],
      ["B", 20],
    ],
    labels: ["A — 10 (25%)", "A — 10 (25%)", "B — 20 (50%)"],
    titles: ["A — 10", "A — 10", "B — 20"],
  },
  { rows: [["B", 20]], labels: ["B — 20 (100%)"], titles: [] },
  {
    rows: [
      ["A", 10],
      ["A", 10],
      ["B", 20],
    ],
    labels: ["A — 10 (25%)", "A — 10 (25%)", "B — 20 (50%)"],
    titles: ["A — 10", "A — 10", "B — 20"],
  },
  {
    rows: [
      ["B", 20],
      ["A", 10],
      ["A", 10],
    ],
    labels: ["B — 20 (50%)", "A — 10 (25%)", "A — 10 (25%)"],
    titles: ["B — 20", "A — 10", "A — 10"],
  },
  {
    rows: [
      ["B", 20],
      ["A", 10],
    ],
    labels: ["B — 20 (67%)", "A — 10 (33%)"],
    titles: ["B — 20", "A — 10"],
  },
  {
    rows: [
      ["A", 10],
      ["A", 10],
      ["A", 10],
      ["B", 20],
    ],
    labels: ["A — 10 (20%)", "A — 10 (20%)", "A — 10 (20%)", "B — 20 (40%)"],
    titles: ["A — 10", "A — 10", "A — 10", "B — 20"],
  },
  // Different typed values can have the same displayed label; separators in
  // business values are permitted as well.
  {
    rows: [
      [1, 10],
      ["1", 10],
      ["A|B-1", 20],
    ],
    labels: ["1 — 10 (25%)", "1 — 10 (25%)", "A|B-1 — 20 (50%)"],
    titles: ["1 — 10", "1 — 10", "A|B-1 — 20"],
  },
  { rows: [], labels: [], titles: [] },
  { rows: [["A", 10]], labels: ["A — 10 (100%)"], titles: [] },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

async function render(kind: "pie" | "donut" | "line", rows: unknown[][]) {
  await act(async () => {
    root.render(
      createElement(BusinessViewVisualization, {
        spec: { kind, x: "category", y: "total" },
        columns,
        rows,
      }),
    );
  });
}

function textOf(selector: string): string[] {
  return Array.from(container.querySelectorAll(selector), (node) => node.textContent?.trim() ?? "");
}

describe("BusinessViewVisualization — React identity across result updates", () => {
  it.each(["pie", "donut"] as const)(
    "keeps exactly the current %s legend, even with repeated rows",
    async (kind) => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      for (const { rows, labels } of revisions) {
        await render(kind, rows);
        expect(textOf(".business-view-chart li")).toEqual(labels);
      }
      expect(errors.mock.calls).toEqual([]);
    },
  );

  it("keeps exactly the current line points, including duplicate values and empty results", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const { rows, titles } of revisions) {
      await render("line", rows);
      expect(textOf(".business-view-line circle title")).toEqual(titles);
      expect(container.querySelectorAll(".business-view-line circle")).toHaveLength(titles.length);
      // A line with zero or one data row uses the table fallback.
      if (rows.length <= 1) {
        expect(
          Array.from(container.querySelectorAll("tbody tr"), (row) =>
            Array.from(row.querySelectorAll("td"), (cell) => cell.textContent),
          ),
        ).toEqual(rows.map((row) => row.map(String)));
      }
    }
    expect(errors.mock.calls).toEqual([]);
  });
});
