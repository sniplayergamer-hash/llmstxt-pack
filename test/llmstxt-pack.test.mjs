import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  estimateTokens,
  partitionByBudget,
  scanDocs,
  generateLlmsFiles,
  checkBrokenLinks,
  validateLlmsTxt
} from "../src/index.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const BIN_PATH = path.join(REPO_ROOT, "bin", "llmstxt-pack.mjs");

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "llmstxt-pack-test-"));
}

test("strictly enforces --max-tokens even when the first doc exceeds budget", () => {
  const bigBody = "token ".repeat(500);
  const docs = [
    { relPath: "big.md", title: "Big", summary: "Big doc", section: "Docs", priority: 100, optional: false, body: bigBody, tokens: estimateTokens(bigBody) },
    { relPath: "small.md", title: "Small", summary: "Small doc", section: "Docs", priority: 10, optional: false, body: "hello world", tokens: estimateTokens("hello world") }
  ];
  const { core, optional, usedTokens } = partitionByBudget(docs, 100);
  assert.ok(usedTokens <= 100, `usedTokens ${usedTokens} exceeded strict cap 100`);
  assert.equal(core.length, 1);
  assert.equal(core[0].relPath, "small.md");
  assert.equal(optional.length, 1);
  assert.equal(optional[0].relPath, "big.md");
});

test("accounts for llms-full.txt header and per-file wrapper overhead across 40 tiny files", () => {
  const docs = [];
  for (let i = 1; i <= 40; i++) {
    docs.push({
      relPath: `p${i}.md`,
      title: `Page ${i}`,
      summary: `Short ${i}`,
      section: "Docs",
      priority: 10,
      optional: false,
      body: `Hi ${i}.`,
      tokens: estimateTokens(`Hi ${i}.`)
    });
  }
  const res = generateLlmsFiles(docs, { title: "Tiny", summary: "Tiny docs.", maxTokens: 100 });
  const actualTokens = estimateTokens(res.llmsFullTxt);
  assert.ok(actualTokens <= 100, `Actual llms-full.txt tokens (${actualTokens}) exceeded strict cap 100`);
  assert.ok(res.stats.coreDocs > 0 && res.stats.optionalDocs > 0);
});

test("warns on stderr when 0 docs fit within --max-tokens", () => {
  const dir = makeTmpDir();
  const out = makeTmpDir();
  fs.writeFileSync(path.join(dir, "huge.md"), "# Huge\n\n" + "word ".repeat(300), "utf8");
  const res = spawnSync(process.execPath, [BIN_PATH, dir, "--out", out, "--max-tokens", "50"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stderr, /Warning: 0 docs fit within --max-tokens 50/i);
});

test("rejects invalid --max-tokens values instead of silently disabling cap", () => {
  const dir = makeTmpDir();
  fs.writeFileSync(path.join(dir, "index.md"), "# Hello\n\nWorld\n", "utf8");
  for (const bad of ["abc", "0", "-50", "12.5"]) {
    const res = spawnSync(process.execPath, [BIN_PATH, dir, "--max-tokens", bad], { encoding: "utf8" });
    assert.notEqual(res.status, 0, `Expected non-zero exit for --max-tokens ${bad}`);
    assert.match(res.stderr, /Invalid --max-tokens/i);
  }
});

test("does not falsely classify api/licenses.md as Optional while keeping LICENSE.md optional", () => {
  const dir = makeTmpDir();
  fs.mkdirSync(path.join(dir, "api"), { recursive: true });
  fs.writeFileSync(path.join(dir, "api", "licenses.md"), "# Licenses API\n\nManage software licenses.\n", "utf8");
  fs.writeFileSync(path.join(dir, "LICENSE.md"), "# MIT License\n\nPermission is hereby granted.\n", "utf8");
  const docs = scanDocs(dir);
  const apiDoc = docs.find((d) => d.relPath === "api/licenses.md");
  const licDoc = docs.find((d) => d.relPath === "LICENSE.md");
  assert.equal(apiDoc.optional, false, "api/licenses.md should NOT be forced into Optional");
  assert.equal(licDoc.optional, true, "LICENSE.md should be Optional");
});

test("link checker ignores inline/fenced code links and resolves VitePress .html and public/ assets", () => {
  const dir = makeTmpDir();
  fs.mkdirSync(path.join(dir, "guide"), { recursive: true });
  fs.mkdirSync(path.join(dir, "public"), { recursive: true });
  fs.writeFileSync(path.join(dir, "guide", "setup.md"), "# Setup\n\nInstall steps.\n", "utf8");
  fs.writeFileSync(path.join(dir, "public", "logo.png"), "PNG", "utf8");
  fs.writeFileSync(
    path.join(dir, "index.md"),
    [
      "# Home",
      "",
      "See [Setup](/guide/setup.html) and ![Logo](/logo.png).",
      "Inline example `[fake](nonexistent.md)` should be ignored.",
      "```md",
      "[fenced](also-missing.md)",
      "```",
      "~~~md",
      "[tilde](still-missing.md)",
      "~~~"
    ].join("\n"),
    "utf8"
  );
  const docs = scanDocs(dir);
  const broken = checkBrokenLinks(docs, dir);
  assert.deepEqual(broken, [], `Unexpected false-positive broken links: ${JSON.stringify(broken)}`);
});

test("link checker catches broken inline and reference-style local links", () => {
  const dir = makeTmpDir();
  fs.writeFileSync(
    path.join(dir, "index.md"),
    [
      "# Home",
      "",
      "See [Missing](./does-not-exist.md) and [RefLink][missing-ref].",
      "",
      "[missing-ref]: ./broken-ref.md"
    ].join("\n"),
    "utf8"
  );
  const docs = scanDocs(dir);
  const broken = checkBrokenLinks(docs, dir);
  assert.equal(broken.length, 2);
  assert.deepEqual(broken.map((b) => b.target).sort(), ["./broken-ref.md", "./does-not-exist.md"]);
});

test("--check detects body content drift in llms-full.txt even when llms.txt index is unchanged", () => {
  const dir = makeTmpDir();
  const out = makeTmpDir();
  const docPath = path.join(dir, "guide.md");
  fs.writeFileSync(docPath, "# Guide\n\nIntro paragraph.\n\nOriginal body details.\n", "utf8");

  execFileSync(process.execPath, [BIN_PATH, dir, "--out", out, "--title", "Demo"], { encoding: "utf8" });

  const okRun = spawnSync(process.execPath, [BIN_PATH, dir, "--out", out, "--title", "Demo", "--check"], { encoding: "utf8" });
  assert.equal(okRun.status, 0, okRun.stderr);

  fs.writeFileSync(docPath, "# Guide\n\nIntro paragraph.\n\nUPDATED body details.\n", "utf8");
  const driftRun = spawnSync(process.execPath, [BIN_PATH, dir, "--out", out, "--title", "Demo", "--check"], { encoding: "utf8" });
  assert.notEqual(driftRun.status, 0, "Expected --check to fail when llms-full.txt drifts");
  assert.match(driftRun.stderr, /llms-full\.txt is out of date/i);
});

test("action.yml passes all inputs safely via env: without shell interpolation injection", () => {
  const yml = fs.readFileSync(path.join(REPO_ROOT, "action.yml"), "utf8");
  const runIdx = yml.indexOf("run: |");
  assert.ok(runIdx > 0, "action.yml should have a bash run block");
  const runBlock = yml.slice(runIdx);
  assert.ok(!runBlock.includes("${{"), "action.yml run block must not interpolate ${{ inputs.* }} directly");
});

test("generated llms.txt validates cleanly and repo itself passes --check and --check-links", () => {
  const res = spawnSync(process.execPath, [BIN_PATH, REPO_ROOT, "--out", REPO_ROOT, "--check", "--check-links"], { encoding: "utf8" });
  assert.equal(res.status, 0, `Repo self-check failed:\n${res.stdout}\n${res.stderr}`);
  const llms = fs.readFileSync(path.join(REPO_ROOT, "llms.txt"), "utf8");
  const v = validateLlmsTxt(llms);
  assert.equal(v.valid, true, v.errors.join("; "));
});

test("link checker ignores Markdown footnote definitions like [^1]: Footnote text", () => {
  const dir = makeTmpDir();
  fs.writeFileSync(
    path.join(dir, "notes.md"),
    "# Notes\n\nSome claim[^1].\n\n[^1]: Footnote explanation text.\n",
    "utf8"
  );
  const docs = scanDocs(dir);
  const broken = checkBrokenLinks(docs, dir);
  assert.deepEqual(broken, []);
});
test("handles UTF-8 BOM and multi-line YAML description: > frontmatter cleanly", () => {
  const dir = makeTmpDir();
  fs.writeFileSync(
    path.join(dir, "guide.md"),
    "\uFEFF---\ntitle: BOM Guide\ndescription: >\n  First line of summary\n  and second line.\n---\n# Heading\n\nBody text.\n",
    "utf8"
  );
  const docs = scanDocs(dir);
  assert.equal(docs[0].title, "BOM Guide");
  assert.equal(docs[0].summary, "First line of summary and second line.");
});

test("percent-encodes filenames containing spaces in generated llms.txt links", () => {
  const dir = makeTmpDir();
  fs.writeFileSync(path.join(dir, "my guide.md"), "# My Guide\n\nSpaced filename.\n", "utf8");
  const docs = scanDocs(dir);
  const res = generateLlmsFiles(docs, { title: "Demo", summary: "Demo." });
  assert.match(res.llmsTxt, /\[My Guide\]\(my%20guide\.md\)/);
});

test("exits with clean 1-line error message instead of stack trace when docs directory does not exist", () => {
  const missing = path.join(os.tmpdir(), "definitely-nonexistent-docs-dir-xyz-999");
  const res = spawnSync(process.execPath, [BIN_PATH, missing], { encoding: "utf8" });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /^Error: Docs directory not found:/);
  assert.ok(!res.stderr.includes("    at "), "Should not dump raw stack trace");
});