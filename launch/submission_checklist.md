# TimingLens v0.5.0 — Zero-Cost ($0) Store & Registry Submission Checklist

| Channel | Cost | Artifact / Endpoint | Status |
| --- | --- | --- | --- |
| **GitHub Repo + Pages** | $0 | `landing/` via `.github/workflows/pages.yml` (13-URL `sitemap.xml`) | Ready to push |
| **VS Code Marketplace** | $0 | `dist/timinglens-v0.5.0.vsix` (`zhiqiangli.timinglens`) | Built & verified |
| **Open VSX Registry** | $0 | `dist/timinglens-v0.5.0.vsix` (`ovsx publish`) | Built & verified |
| **Microsoft Edge Add-ons** | $0 | `dist/timinglens-v0.5.0-chrome-edge.zip` + 6 PNGs in `dist/store_assets/` | Built & verified |
| **Firefox Add-ons (AMO)** | $0 | `dist/timinglens-v0.5.0-firefox-amo.zip` (`timinglens@zhiqiangli.dev`, `data_collection_permissions: none`) | Built & verified |
| **GitHub Marketplace Action** | $0 | `action.yml` (tag `v0.5.0` and publish release) | Ready to tag |
| **npm Registry** | $0 | `package.json` (`timing-lens`, bin `timinglens` & `timinglens-mcp`) | Ready to publish |
| **MCP Registry / Glama / Smithery** | $0 | `bin/timinglens-mcp.mjs` (4 local stdio tools) | Verified |

## Pre-Submission Verification Commands
```bash
npm test
npm run build:seo
npm run build:pkg
```
