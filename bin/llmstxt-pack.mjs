#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { scanDocs, generateLlmsFiles, checkBrokenLinks, validateLlmsTxt } from "../src/index.mjs";

function parseArgs(argv) {
  const args = {
    docsDir: ".",
    outDir: ".",
    baseUrl: "",
    title: "",
    summary: "",
    maxTokens: 32000,
    checkLinks: false,
    check: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") args.help = true;
    else if (token === "--check-links") args.checkLinks = true;
    else if (token === "--check") args.check = true;
    else if (token === "--out" && argv[i + 1]) args.outDir = argv[++i];
    else if (token === "--base-url" && argv[i + 1]) args.baseUrl = argv[++i];
    else if (token === "--title" && argv[i + 1]) args.title = argv[++i];
    else if (token === "--summary" && argv[i + 1]) args.summary = argv[++i];
    else if (token === "--max-tokens" && argv[i + 1]) args.maxTokens = Number(argv[++i]);
    else if (!token.startsWith("-")) args.docsDir = token;
  }
  return args;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`llmstxt-pack - Zero-API-key deterministic llms.txt v2 generator

Usage:
  npx llmstxt-pack [docsDir] [options]

Options:
  --out <dir>          Output directory for llms.txt and llms-full.txt (default: .)
  --base-url <url>     Base URL prefix for doc links
  --title <text>       H1 project title
  --summary <text>     One-line blockquote summary
  --max-tokens <num>   Token budget for core llms-full.txt (default: 32000)
  --check-links        Fail with exit code 1 if broken local Markdown links exist
  --check              CI drift check: verify existing llms.txt matches generated output
  -h, --help           Show help`);
    process.exit(0);
  }

  const started = Date.now();
  const docs = scanDocs(opts.docsDir);
  if (docs.length === 0) {
    console.error("No Markdown (.md/.mdx) files found.");
    process.exit(1);
  }

  if (opts.checkLinks) {
    const broken = checkBrokenLinks(docs, opts.docsDir);
    if (broken.length > 0) {
      console.error(`Found ${broken.length} broken local link(s):`);
      for (const b of broken) console.error(`  - ${b.source} -> ${b.target}`);
      process.exit(1);
    }
  }

  const title = opts.title || path.basename(path.resolve(opts.docsDir));
  const result = generateLlmsFiles(docs, {
    title,
    summary: opts.summary || `Curated documentation index for ${title}.`,
    baseUrl: opts.baseUrl,
    maxTokens: opts.maxTokens
  });

  const validation = validateLlmsTxt(result.llmsTxt);
  if (!validation.valid) {
    console.error("Generated llms.txt failed validation:", validation.errors.join("; "));
    process.exit(1);
  }

  const outDir = path.resolve(opts.outDir);
  const llmsPath = path.join(outDir, "llms.txt");
  const fullPath = path.join(outDir, "llms-full.txt");

  if (opts.check) {
    if (!fs.existsSync(llmsPath)) {
      console.error(`Drift check failed: ${llmsPath} does not exist.`);
      process.exit(1);
    }
    const existing = fs.readFileSync(llmsPath, "utf8");
    if (existing !== result.llmsTxt) {
      console.error("Drift check failed: llms.txt is out of date. Run llmstxt-pack to update.");
      process.exit(1);
    }
    console.log(`OK: llms.txt is up to date (${result.stats.coreDocs} core, ${result.stats.optionalDocs} optional).`);
    process.exit(0);
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(llmsPath, result.llmsTxt, "utf8");
  fs.writeFileSync(fullPath, result.llmsFullTxt, "utf8");

  const elapsed = Date.now() - started;
  console.log(
    `Generated llms.txt and llms-full.txt in ${elapsed}ms ` +
    `(${result.stats.coreDocs} core docs / ~${result.stats.coreTokens} tokens, ${result.stats.optionalDocs} optional).`
  );
}

main();
