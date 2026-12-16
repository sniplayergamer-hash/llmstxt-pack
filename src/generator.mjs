import { estimateTokens } from "./budget.mjs";

function titleCase(str) {
  return str
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function encodeRelPath(relPath) {
  return relPath.split("/").map((seg) => encodeURIComponent(seg)).join("/");
}

function buildUrl(relPath, baseUrl) {
  const encoded = encodeRelPath(relPath);
  if (!baseUrl) return encoded;
  return `${baseUrl.replace(/\/+$/, "")}/${encoded.replace(/^\/+/, "")}`;
}

function renderFullDocBlock(doc, baseUrl) {
  return ["---", `Source: ${buildUrl(doc.relPath, baseUrl)}`, `Title: ${doc.title}`, "---", "", doc.body, ""].join("\n");
}

export function generateLlmsFiles(docs, options = {}) {
  const {
    title = "Documentation",
    summary = "Curated documentation index generated deterministically for AI agents.",
    baseUrl = "",
    maxTokens = 32000
  } = options;

  if (maxTokens !== undefined && maxTokens !== null) {
    if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens) || !Number.isInteger(maxTokens) || maxTokens < 1) {
      throw new RangeError(`maxTokens must be a positive integer, got: ${maxTokens}`);
    }
  }

  const sorted = [...docs].sort((a, b) => {
    if (a.optional !== b.optional) return a.optional ? 1 : -1;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.relPath.localeCompare(b.relPath);
  });

  const core = [];
  const optional = [];
  const fullLines = [`# ${title}`, "", `> ${summary}`, ""];
  let currentFull = fullLines.join("\n").trim() + "\n";

  for (const doc of sorted) {
    if (doc.optional) {
      optional.push(doc);
      continue;
    }
    const block = renderFullDocBlock(doc, baseUrl);
    const candidateLines = [...fullLines, block];
    const candidateFull = candidateLines.join("\n").trim() + "\n";
    if (maxTokens > 0 && estimateTokens(candidateFull) > maxTokens) {
      optional.push({ ...doc, movedByBudget: true });
    } else {
      core.push(doc);
      fullLines.push(block);
      currentFull = candidateFull;
    }
  }

  const grouped = new Map();
  for (const doc of core) {
    const sec = titleCase(doc.section);
    if (!grouped.has(sec)) grouped.set(sec, []);
    grouped.get(sec).push(doc);
  }

  const indexLines = [`# ${title}`, "", `> ${summary}`, ""];
  for (const [section, items] of grouped.entries()) {
    indexLines.push(`## ${section}`, "");
    for (const item of items) {
      indexLines.push(`- [${item.title}](${buildUrl(item.relPath, baseUrl)}): ${item.summary}`);
    }
    indexLines.push("");
  }

  if (optional.length > 0) {
    indexLines.push("## Optional", "");
    for (const item of optional) {
      indexLines.push(`- [${item.title}](${buildUrl(item.relPath, baseUrl)}): ${item.summary}`);
    }
    indexLines.push("");
  }

  return {
    llmsTxt: indexLines.join("\n").trim() + "\n",
    llmsFullTxt: currentFull,
    stats: {
      totalDocs: docs.length,
      coreDocs: core.length,
      optionalDocs: optional.length,
      coreTokens: estimateTokens(currentFull),
      maxTokens
    }
  };
}
