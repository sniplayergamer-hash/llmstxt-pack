import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { scanDocs, generateLlmsFiles, checkBrokenLinks, validateLlmsTxt } from "../src/index.mjs";

function makeTempDocs(structure) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "llmstxt-pack-"));
  for (const [rel, content] of Object.entries(structure)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
  return dir;
}

test("scans frontmatter, headings, and builds valid llms.txt v2", () => {
  const dir = makeTempDocs({
    "index.md": "---\ntitle: Quickstart\ndescription: Get started in 30 seconds.\npriority: 90\n---\n# Quickstart\nInstall and run.",
    "guides/auth.md": "# Auth Guide\nConfigure OAuth safely without secrets.\nSee [Quickstart](../index.md).",
    "CHANGELOG.md": "# Changelog\nAll notable changes."
  });

  const docs = scanDocs(dir);
  assert.equal(docs.length, 3);
  assert.equal(checkBrokenLinks(docs, dir).length, 0);

  const out = generateLlmsFiles(docs, {
    title: "MyLib",
    baseUrl: "https://docs.example.com",
    maxTokens: 5000
  });

  assert.equal(validateLlmsTxt(out.llmsTxt).valid, true);
  assert.match(out.llmsTxt, /# MyLib/);
  assert.match(out.llmsTxt, /https:\/\/docs\.example\.com\/index\.md/);
  assert.match(out.llmsTxt, /## Optional/);
  assert.match(out.llmsTxt, /CHANGELOG\.md/);
});

test("enforces strict token budget by moving overflow docs to Optional", () => {
  const longBody = "word ".repeat(600);
  const dir = makeTempDocs({
    "a.md": `# Doc A\n${longBody}`,
    "b.md": `# Doc B\n${longBody}`
  });

  const docs = scanDocs(dir);
  const out = generateLlmsFiles(docs, { title: "BudgetTest", maxTokens: 400 });
  assert.equal(out.stats.coreDocs, 1);
  assert.equal(out.stats.optionalDocs, 1);
  assert.match(out.llmsTxt, /## Optional/);
});

test("detects broken local links", () => {
  const dir = makeTempDocs({
    "guide.md": "# Guide\nRead [Missing](./does-not-exist.md)."
  });
  const docs = scanDocs(dir);
  const broken = checkBrokenLinks(docs, dir);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].target, "./does-not-exist.md");
});

test("CLI writes files and passes --check drift mode", () => {
  const dir = makeTempDocs({
    "README.md": "# Demo\nClean deterministic documentation."
  });
  const outDir = path.join(dir, "out");
  const bin = path.resolve("bin/llmstxt-pack.mjs");

  execFileSync(process.execPath, [bin, dir, "--out", outDir, "--title", "Demo", "--check-links"]);
  assert.equal(fs.existsSync(path.join(outDir, "llms.txt")), true);
  assert.equal(fs.existsSync(path.join(outDir, "llms-full.txt")), true);

  execFileSync(process.execPath, [bin, dir, "--out", outDir, "--title", "Demo", "--check"]);
});
