// ==============================================================================
// GapLens AI — Prerequisite Graph Cycle Validation Helper
// Pure function shared between API routes and unit tests.
// ==============================================================================

export interface PrerequisiteEdgeRef {
  topic_id: string;
  prerequisite_topic_id: string;
}

/**
 * Checks whether adding `prerequisiteTopicId -> topicId` would introduce a cycle.
 * Returns true iff `topicId === prerequisiteTopicId` or `prerequisiteTopicId` is
 * already reachable downstream from `topicId`.
 */
export function wouldCreateCycle(
  edges: PrerequisiteEdgeRef[],
  topicId: string,
  prerequisiteTopicId: string
): boolean {
  if (topicId === prerequisiteTopicId) return true;

  const downstream = new Map<string, string[]>();
  for (const edge of edges) {
    const list = downstream.get(edge.prerequisite_topic_id) || [];
    list.push(edge.topic_id);
    downstream.set(edge.prerequisite_topic_id, list);
  }

  const visited = new Set<string>();
  const queue: string[] = [topicId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === prerequisiteTopicId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of downstream.get(current) || []) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }

  return false;
}
