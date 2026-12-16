/**
 * Deterministic, zero-dependency token estimator and strict budget partitioner.
 */
export function estimateTokens(text) {
  if (!text) return 0;
  const cleaned = String(text).trim();
  if (!cleaned) return 0;
  const wordLike = cleaned.split(/\s+/).length;
  const charEstimate = Math.ceil(cleaned.length / 4);
  return Math.max(1, Math.round((wordLike * 1.3 + charEstimate) / 2));
}

export function partitionByBudget(docs, maxTokens) {
  if (maxTokens !== undefined && maxTokens !== null) {
    if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens) || !Number.isInteger(maxTokens) || maxTokens < 1) {
      throw new RangeError(`maxTokens must be a positive integer, got: ${maxTokens}`);
    }
  }

  const core = [];
  const optional = [];
  let usedTokens = 0;

  const sorted = [...docs].sort((a, b) => {
    if (a.optional !== b.optional) return a.optional ? 1 : -1;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.relPath.localeCompare(b.relPath);
  });

  for (const doc of sorted) {
    if (doc.optional) {
      optional.push(doc);
      continue;
    }
    if (maxTokens > 0 && usedTokens + doc.tokens > maxTokens) {
      optional.push({ ...doc, movedByBudget: true });
    } else {
      core.push(doc);
      usedTokens += doc.tokens;
    }
  }

  return { core, optional, usedTokens };
}
