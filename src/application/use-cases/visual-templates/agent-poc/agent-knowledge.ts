import type { AgentOperationalMemory } from "./agent-memory";

export type AgentKnowledgeKind = "constraint" | "operation";

export type AgentKnowledgeEntry = {
  key: string;
  kind: AgentKnowledgeKind;
  value: string;
  sourceMissionId: string;
  createdAt: string;
  updatedAt: string;
};

export function emptyAgentKnowledge(): AgentKnowledgeEntry[] {
  return [];
}

function entry(
  kind: AgentKnowledgeKind,
  value: string,
  sourceMissionId: string,
  now: string,
): AgentKnowledgeEntry {
  const clean = value.trim();
  return {
    key: `${kind}:${clean}`,
    kind,
    value: clean,
    sourceMissionId,
    createdAt: now,
    updatedAt: now,
  };
}

/** Seules les connaissances structurelles valides remontent au niveau conversation. */
export function promoteMissionKnowledge(
  current: AgentKnowledgeEntry[],
  memory: AgentOperationalMemory,
  sourceMissionId: string,
  now = new Date().toISOString(),
): AgentKnowledgeEntry[] {
  const byKey = new Map(current.map((item) => [item.key, item]));
  const candidates = [
    ...memory.constraints.map((value) => entry("constraint", value, sourceMissionId, now)),
    ...memory.validatedOperations.map((value) => entry("operation", value, sourceMissionId, now)),
  ];
  for (const candidate of candidates) {
    const existing = byKey.get(candidate.key);
    byKey.set(
      candidate.key,
      existing === undefined
        ? candidate
        : {
            ...existing,
            sourceMissionId,
            updatedAt: now,
          },
    );
  }
  return [...byKey.values()];
}

export function applyKnowledgeToMemory(
  memory: AgentOperationalMemory,
  knowledge: AgentKnowledgeEntry[],
): AgentOperationalMemory {
  return {
    ...memory,
    constraints: [
      ...new Set([
        ...memory.constraints,
        ...knowledge.filter((entry) => entry.kind === "constraint").map((entry) => entry.value),
      ]),
    ],
    validatedOperations: [
      ...new Set([
        ...memory.validatedOperations,
        ...knowledge.filter((entry) => entry.kind === "operation").map((entry) => entry.value),
      ]),
    ],
  };
}
