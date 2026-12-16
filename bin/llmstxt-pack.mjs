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
    if (token === "-h" || token === "--help") {
      args.help = true;
    } else if (token === "--check-links") {
      args.checkLinks = true;
    } else if (token === "--check") {
      args.check = true;
    } else if (token === "--out") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --out");
      args.outDir = argv[++i];
    } else if (token === "--base-url") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --base-url");
      args.baseUrl = argv[++i];
    } else if (token === "--title") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --title");
      args.title = argv[++i];
    } else if (token === "--summary") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --summary");
      args.summary = argv[++i];
    } else if (token === "--max-tokens") {
      if (i + 1 >= argv.length) throw new Error("Missing value for --max-tokens");
      const raw = argv[++i];
      if (!/^[1-9]\d*$/.test(raw)) {
        throw new Error(`Invalid --max-tokens value "${raw}": expected a positive integer.`);
      }
      args.maxTokens = Number(raw);
    } else if (token.startsWith("-")) {
      throw new Error(`Unknown option: ${token}`);
    } else {
      args.docsDir = token;
    }
  }
  return args;
}

function inferProjectTitle(docsDir) {
  const absDocs = path.resolve(docsDir);
  for (const candidate of [path.join(absDocs, "package.json"), path.join(path.dirname(absDocs), "package.json")]) {
    if (fs.existsSync(candidate)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (typeof pkg.name === "string" && pkg.name.trim()) {
          return pkg.name.trim();
        }
      } catch {
        // fallback to basename
      }
    }
  }
  return path.basename(absDocs);
}

function normalizeEol(text) {
  return text.replace(/\r\n/g, "\n");
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  if (opts.help) {
    console.log(`llmstxt-pack - Zero-API-key deterministic llms.txt v2 generator

Usage:
  npx github:sniplayergamer-hash/llmstxt-pack [docsDir] [options]

Options:
  --out <dir>          Output directory for llms.txt and llms-full.txt (default: .)
  --base-url <url>     Base URL prefix for doc links
  --title <text>       H1 project title (default: package.json name or directory name)
  --summary <text>     One-line blockquote summary
  --max-tokens <num>   Strict positive integer token budget for core llms-full.txt (default: 32000)
  --check-links        Fail with exit code 1 if broken local Markdown links exist
  --check              CI drift check: verify existing llms.txt AND llms-full.txt match generated output
  -h, --help           Show help`);
    process.exit(0);
  }

  const started = Date.now();
  let docs;
  try {
    docs = scanDocs(opts.docsDir);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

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

  const title = opts.title || inferProjectTitle(opts.docsDir);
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

  if (result.stats.coreDocs === 0 && result.stats.optionalDocs > 0) {
    console.error(
      `Warning: 0 docs fit within --max-tokens ${opts.maxTokens}; all ${result.stats.optionalDocs} doc(s) were moved to Optional and llms-full.txt contains only the header.`
    );
  }

  const outDir = path.resolve(opts.outDir);
  const llmsPath = path.join(outDir, "llms.txt");
  const fullPath = path.join(outDir, "llms-full.txt");

  if (opts.check) {
    const driftErrors = [];
    if (!fs.existsSync(llmsPath)) {
      driftErrors.push(`${llmsPath} does not exist.`);
    } else if (normalizeEol(fs.readFileSync(llmsPath, "utf8")) !== normalizeEol(result.llmsTxt)) {
      driftErrors.push("llms.txt is out of date.");
    }

    if (!fs.existsSync(fullPath)) {
      driftErrors.push(`${fullPath} does not exist.`);
    } else if (normalizeEol(fs.readFileSync(fullPath, "utf8")) !== normalizeEol(result.llmsFullTxt)) {
      driftErrors.push("llms-full.txt is out of date.");
    }

    if (driftErrors.length > 0) {
      console.error("Drift check failed:", driftErrors.join(" "), "Run llmstxt-pack to update.");
      process.exit(1);
    }
    console.log(`OK: llms.txt and llms-full.txt are up to date (${result.stats.coreDocs} core, ${result.stats.optionalDocs} optional).`);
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
