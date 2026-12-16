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

export function partitionByBudget(docs, maxTokens, options = {}) {
  if (maxTokens !== undefined && maxTokens !== null) {
    if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens) || !Number.isInteger(maxTokens) || maxTokens < 1) {
      throw new RangeError(`maxTokens must be a positive integer, got: ${maxTokens}`);
    }
  }

  const overheadTokens = typeof options.overheadTokens === "number" ? options.overheadTokens : 0;
  const getDocTokens = typeof options.getDocTokens === "function" ? options.getDocTokens : (d) => d.tokens;

  const core = [];
  const optional = [];
  let usedTokens = overheadTokens;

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
    const cost = getDocTokens(doc);
    if (maxTokens > 0 && usedTokens + cost > maxTokens) {
      optional.push({ ...doc, movedByBudget: true });
    } else {
      core.push(doc);
      usedTokens += cost;
    }
  }

  return { core, optional, usedTokens };
}
