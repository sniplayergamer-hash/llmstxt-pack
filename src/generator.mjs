import { estimateTokens, partitionByBudget } from "./budget.mjs";

function titleCase(str) {
  return str
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildUrl(relPath, baseUrl) {
  if (!baseUrl) return relPath;
  return `${baseUrl.replace(/\/+$/, "")}/${relPath.replace(/^\/+/, "")}`;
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

  const fullHeader = `# ${title}\n\n> ${summary}\n`;
  const overheadTokens = estimateTokens(fullHeader);

  const { core, optional } = partitionByBudget(docs, maxTokens, {
    overheadTokens,
    getDocTokens: (doc) => estimateTokens(renderFullDocBlock(doc, baseUrl))
  });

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

  const fullLines = [`# ${title}`, "", `> ${summary}`, ""];
  for (const doc of core) {
    fullLines.push(renderFullDocBlock(doc, baseUrl));
  }

  const llmsFullTxt = fullLines.join("\n").trim() + "\n";

  return {
    llmsTxt: indexLines.join("\n").trim() + "\n",
    llmsFullTxt,
    stats: {
      totalDocs: docs.length,
      coreDocs: core.length,
      optionalDocs: optional.length,
      coreTokens: estimateTokens(llmsFullTxt),
      maxTokens
    }
  };
}
