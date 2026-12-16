import fs from "node:fs";
import path from "node:path";
import { estimateTokens } from "./budget.mjs";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".vitepress",
  ".docusaurus",
  "__pycache__"
]);

const DOC_EXTS = new Set([".md", ".mdx"]);
const OPTIONAL_BASENAME_RE = /^(changelog|changes|history|license|licence|contributing|code_of_conduct|security)(\.mdx?)?$/i;

export function parseFrontmatter(raw) {
  const cleanRaw = typeof raw === "string" ? raw.replace(/^\uFEFF/, "") : "";
  const match = cleanRaw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: {}, body: cleanRaw };

  const meta = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    let val = line.slice(idx + 1).trim();

    // Handle YAML folded (>, >-) and literal (|, |-) multi-line block scalars
    if (/^[>|][+-]?$/.test(val)) {
      const folded = val.startsWith(">");
      const blockLines = [];
      while (i + 1 < lines.length && (/^[ \t]+/.test(lines[i + 1]) || lines[i + 1].trim() === "")) {
        i++;
        blockLines.push(lines[i].trim());
      }
      val = folded
        ? blockLines.filter(Boolean).join(" ").trim()
        : blockLines.join("\n").trim();
    } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  return { meta, body: cleanRaw.slice(match[0].length) };
}

export function extractTitleAndSummary(body, fallbackTitle) {
  const lines = body.split(/\r?\n/);
  let title = fallbackTitle;
  let summary = "";
  let inCode = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("```") || line.startsWith("~~~")) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !line) continue;

    if (line.startsWith("# ") && title === fallbackTitle) {
      title = line.slice(2).trim();
      continue;
    }
    if (!summary && !line.startsWith("#") && !line.startsWith("!") && !line.startsWith("<") && !line.startsWith("|")) {
      summary = line.replace(/\[(.*?)\]\(.*?\)/g, "$1").replace(/[*_`]/g, "").slice(0, 180);
      break;
    }
  }
  return { title, summary };
}

function stripCodeBlocksAndSpans(markdown) {
  const lines = markdown.split(/\r?\n/);
  const out = [];
  let fence = null;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!fence) {
      const m = /^(`{3,}|~{3,})/.exec(trimmed);
      if (m) {
        fence = m[1][0];
        continue;
      }
      out.push(line.replace(/(`+)[^`]*?\1/g, ""));
    } else {
      const closeRe = fence === "`" ? /^`{3,}\s*$/ : /^~{3,}\s*$/;
      if (closeRe.test(trimmed)) {
        fence = null;
      }
    }
  }
  return out.join("\n");
}

function isLocalTarget(target) {
  return (
    target &&
    !target.startsWith("http://") &&
    !target.startsWith("https://") &&
    !target.startsWith("mailto:") &&
    !target.startsWith("tel:") &&
    !target.startsWith("data:") &&
    !target.startsWith("#")
  );
}

export function extractLocalLinks(body) {
  const links = [];
  const stripped = stripCodeBlocksAndSpans(body);

  const inlineRegex = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = inlineRegex.exec(stripped)) !== null) {
    const target = match[1];
    if (isLocalTarget(target)) {
      links.push(target.split("#")[0].split("?")[0]);
    }
  }

  const refDefRegex = /^[ \t]{0,3}\[(?!\^)[^\]]+\]:[ \t]*<?([^>\s]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/gm;
  while ((match = refDefRegex.exec(stripped)) !== null) {
    const target = match[1];
    if (isLocalTarget(target)) {
      links.push(target.split("#")[0].split("?")[0]);
    }
  }

  return links.filter(Boolean);
}

function walkDir(dir, rootDir, acc = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".") && entry.name !== ".github") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walkDir(fullPath, rootDir, acc);
    } else if (DOC_EXTS.has(path.extname(entry.name).toLowerCase())) {
      acc.push(fullPath);
    }
  }
  return acc;
}

export function scanDocs(docsDir) {
  const absRoot = path.resolve(docsDir);
  if (!fs.existsSync(absRoot)) {
    throw new Error(`Docs directory not found: ${absRoot}`);
  }
  const files = walkDir(absRoot, absRoot).sort();
  return files.map((filePath) => {
    const raw = fs.readFileSync(filePath, "utf8");
    const relPath = path.relative(absRoot, filePath).replace(/\\/g, "/");
    const { meta, body } = parseFrontmatter(raw);
    const baseName = path.basename(relPath);
    const fallbackTitle = path.basename(relPath, path.extname(relPath));
    const extracted = extractTitleAndSummary(body, fallbackTitle);

    const parts = relPath.split("/");
    const inferredSection = parts.length > 1 ? parts[0] : "Docs";
    const isIndex = /^(readme|index)\.mdx?$/i.test(baseName);
    const parsedPriority = meta.priority !== undefined ? Number(meta.priority) : (isIndex ? 100 : 10);

    return {
      filePath,
      relPath,
      title: meta.title || extracted.title,
      summary: (meta.description || extracted.summary || `Documentation page for ${relPath}`).replace(/\r?\n/g, " "),
      section: meta.section || inferredSection,
      priority: Number.isFinite(parsedPriority) ? parsedPriority : (isIndex ? 100 : 10),
      optional: meta.optional === "true" || (meta.optional !== "false" && OPTIONAL_BASENAME_RE.test(baseName)),
      body: body.trim(),
      tokens: estimateTokens(body),
      localLinks: extractLocalLinks(body)
    };
  });
}
