# llmstxt-pack

**Zero-API-key, zero-dependency CLI & GitHub Action to build token-budgeted `llms.txt` v2 and `llms-full.txt` directly from your local Markdown/MDX docs.**

Built for VitePress, Docusaurus, MkDocs, Mintlify, and plain Markdown repositories. No web scraping, no LLM bills, no 5,000-line sitemap bloat.

## Quickstart

```bash
npx github:sniplayergamer-hash/llmstxt-pack ./docs --base-url https://docs.example.com --max-tokens 32000 --check-links
```

Outputs:
- `llms.txt` — curated Markdown index compliant with `llms.txt` v2 (`# Title`, `> Summary`, grouped `## Sections`, and `## Optional` for overflow/changelogs).
- `llms-full.txt` — concatenated core docs strictly capped by `--max-tokens`.

## Why `llmstxt-pack`?

| Feature | `llmstxt-pack` | Hosted Crawlers (Apify / Firecrawl) | LLM-Based Generators |
|---|---|---|---|
| API Key Required | **None** | Yes (cloud account) | Yes (LLM API key) |
| Runtime Dependencies | **0** (Node 18+ stdlib) | Cloud actor | Heavy SDKs |
| Speed (50 docs) | **< 200 ms** | Seconds to minutes | Minutes |
| Token Budget Overflow -> `## Optional` | **Built-in** | Manual | Unpredictable |
| CI Broken Link & Drift Check (`--check`) | **Built-in** | No | No |

## GitHub Action (CI Gate)

```yaml
name: Check llms.txt
on: [push, pull_request]
jobs:
  llms-txt:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: sniplayergamer-hash/llmstxt-pack@v1
        with:
          docs-dir: docs
          max-tokens: "32000"
          check-links: "true"
          check-drift: "true"
```

## CLI Flags

| Flag | Default | Description |
|---|---|---|
| `--out <dir>` | `.` | Output folder for `llms.txt` and `llms-full.txt` |
| `--base-url <url>` | `""` | Prefix relative paths with your hosted docs URL |
| `--title <text>` | Folder name | H1 title in `llms.txt` |
| `--summary <text>` | Auto | One-line blockquote summary |
| `--max-tokens <num>` | `32000` | Core token budget; overflow moves to `## Optional` |
| `--check-links` | `false` | Exit 1 on broken local Markdown links |
| `--check` | `false` | CI drift check: fail if committed `llms.txt` is stale |

## When to Use (and When NOT to Use)

- **Use `llmstxt-pack`** when your docs live in Git as `.md`/`.mdx` files and you want deterministic, fast, zero-cost `llms.txt` generation in CI.
- **Do NOT use `llmstxt-pack`** if you need to crawl a closed third-party website where you do not have access to the source Markdown files.

## Development

```bash
npm test
```

## License

MIT
