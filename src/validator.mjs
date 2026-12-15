import fs from "node:fs";
import path from "node:path";

export function checkBrokenLinks(docs, docsRoot) {
  const absRoot = path.resolve(docsRoot);
  const broken = [];
  for (const doc of docs) {
    const docDir = path.dirname(doc.filePath);
    for (const link of doc.localLinks) {
      const targetPath = link.startsWith("/")
        ? path.join(absRoot, link)
        : path.resolve(docDir, link);
      const candidates = [
        targetPath,
        `${targetPath}.md`,
        `${targetPath}.mdx`,
        path.join(targetPath, "index.md"),
        path.join(targetPath, "README.md")
      ];
      const exists = candidates.some((c) => fs.existsSync(c));
      if (!exists) {
        broken.push({ source: doc.relPath, target: link });
      }
    }
  }
  return broken;
}

export function validateLlmsTxt(content) {
  const errors = [];
  const lines = content.split(/\r?\n/);
  if (!lines.some((l) => l.startsWith("# "))) {
    errors.push("Missing required H1 title (# Project Name).");
  }
  if (!lines.some((l) => l.startsWith("> "))) {
    errors.push("Missing recommended summary blockquote (> Summary).");
  }
  if (!lines.some((l) => /^- \[.+?\]\(.+?\)/.test(l))) {
    errors.push("No curated Markdown link entries found.");
  }
  return { valid: errors.length === 0, errors };
}
