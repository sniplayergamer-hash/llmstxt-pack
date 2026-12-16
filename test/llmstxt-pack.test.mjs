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

test("link checker still catches genuinely broken local links", () => {
  const dir = makeTmpDir();
  fs.writeFileSync(path.join(dir, "index.md"), "# Home\n\nSee [Missing](./does-not-exist.md).\n", "utf8");
  const docs = scanDocs(dir);
  const broken = checkBrokenLinks(docs, dir);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].target, "./does-not-exist.md");
});

test("--check detects body content drift in llms-full.txt even when llms.txt index is unchanged", () => {
  const dir = makeTmpDir();
  const out = makeTmpDir();
  const docPath = path.join(dir, "guide.md");
  fs.writeFileSync(docPath, "# Guide\n\nIntro paragraph.\n\nOriginal body details.\n", "utf8");

  execFileSync(process.execPath, [BIN_PATH, dir, "--out", out, "--title", "Demo"], { encoding: "utf8" });

  // Passes right after generation
  const okRun = spawnSync(process.execPath, [BIN_PATH, dir, "--out", out, "--title", "Demo", "--check"], { encoding: "utf8" });
  assert.equal(okRun.status, 0, okRun.stderr);

  // Modify body content only (title & summary stay identical -> llms.txt unchanged, llms-full.txt changed!)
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
