import fs from "node:fs";
import path from "node:path";

function expandCandidates(baseTarget) {
  const list = [
    baseTarget,
    `${baseTarget}.md`,
    `${baseTarget}.mdx`,
    path.join(baseTarget, "index.md"),
    path.join(baseTarget, "index.mdx"),
    path.join(baseTarget, "README.md")
  ];
  // Support VitePress/Docusaurus .html routes (e.g. /guide/setup.html -> guide/setup.md)
  if (/\.html?$/i.test(baseTarget)) {
    const stem = baseTarget.replace(/\.html?$/i, "");
    list.push(`${stem}.md`, `${stem}.mdx`, path.join(stem, "index.md"), path.join(stem, "index.mdx"));
  }
  return list;
}

export function checkBrokenLinks(docs, docsRoot) {
  const absRoot = path.resolve(docsRoot);
  const parentRoot = path.dirname(absRoot);
  const broken = [];

  for (const doc of docs) {
    const docDir = path.dirname(doc.filePath);
    for (const link of doc.localLinks) {
      let decoded = link;
      try {
        decoded = decodeURIComponent(link);
      } catch {
        // keep raw link if malformed percent-encoding
      }

      const candidates = [];
      if (decoded.startsWith("/")) {
        const cleanRel = decoded.replace(/^\/+/, "");
        candidates.push(...expandCandidates(path.join(absRoot, cleanRel)));
        // Support VitePress / Docusaurus public & static asset folders
        candidates.push(
          path.join(absRoot, "public", cleanRel),
          path.join(absRoot, "static", cleanRel),
          path.join(parentRoot, "public", cleanRel),
          path.join(parentRoot, "static", cleanRel)
        );
      } else {
        candidates.push(...expandCandidates(path.resolve(docDir, decoded)));
      }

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
