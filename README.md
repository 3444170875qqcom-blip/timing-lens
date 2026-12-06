# TimingLens v0.5.0

**Zero-upload, zero-dependency FPGA & ASIC Static Timing Analysis (`.sta.rpt` / Vivado / OpenSTA), IEEE 1364 `.vcd` Waveform Viewer, SDC/XDC Constraint Linter, Stdio MCP Server, and CI Regression Gate.**

Part of **SiliconSuite** alongside [SiliconLens](https://3444170875qqcom-blip.github.io/silicon-lens/).

## Verified Real Intel/Altera Quartus TimeQuest Benchmarks (`EP4CE6F17C8`, 100.0 MHz target)

| Design Variant | Status | Slow 85C Fmax | Setup WNS | Setup TNS | Critical Data Delay | ΔFmax vs Comb |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `dot4_comb` | VIOLATED | 79.09 MHz | -2.644 ns | -35.478 ns | 13.002 ns | — |
| `dot4_pipe1` | **MET** | **125.19 MHz** | **+2.012 ns** | **0.000 ns** | 3.435 ns | **+46.10 MHz (+58.3%)** |
| `dot4_pipe2` | **MET** | **106.18 MHz** | **+0.582 ns** | **0.000 ns** | 4.822 ns | **+27.09 MHz (+34.3%)** |
| `dot8_comb` | VIOLATED | 72.94 MHz | -3.710 ns | -49.973 ns | 13.634 ns | — |
| `dot8_pipe1` | **MET** | **103.97 MHz** | **+0.382 ns** | **0.000 ns** | 9.514 ns | **+31.03 MHz (+42.5%)** |

## Distribution Surfaces
- **Pure ESM Core (`src/lib/`)**: `sta_parser.js`, `vcd_parser.js`, `sdc_lint.js`, `analyzer.js` — zero external npm dependencies.
- **VS Code & Open VSX (`dist/timinglens-v0.5.0.vsix`)**: Right-click any `.rpt`, `.vcd`, `.sdc`, or `.xdc` file for interactive Webview waterfalls, diff tables, waveforms, and lint panels.
- **Edge Add-ons & Firefox AMO (`dist/timinglens-v0.5.0-chrome-edge.zip`, `dist/timinglens-v0.5.0-firefox-amo.zip`)**: Side Panel extension with drag-drop and one-click "Analyze Page" on raw GitHub/CI timing logs.
- **CLI (`bin/timinglens.mjs`)**: `analyze`, `diff`, `vcd`, `lint-sdc`, `ci-gate`.
- **MCP Server (`bin/timinglens-mcp.mjs`)**: Stdio JSON-RPC 2.0 server exposing `analyze_timing_report`, `diff_timing_reports`, `inspect_vcd`, and `lint_sdc`.
- **GitHub Marketplace Action (`action.yml`)**: Automated PR timing closure gate + Markdown Job Summary.

## Quick Start
```bash
# Run full test suite (5 real Quartus reports + Vivado + OpenSTA + VCD + SDC + CLI + MCP)
npm test

# Analyze a report or export critical-path SVG
node bin/timinglens.mjs analyze samples/dot4_comb.sta.rpt --svg critical.svg

# Compare baseline vs pipelined RTL
node bin/timinglens.mjs diff samples/dot4_comb.sta.rpt samples/dot4_pipe1.sta.rpt --md

# Gate CI builds (exits 1 if WNS < 0.0 ns)
node bin/timinglens.mjs ci-gate samples/dot4_pipe1.sta.rpt --base samples/dot4_comb.sta.rpt --min-wns 0.0

# Build 12 standalone pSEO tool pages + sitemap.xml
npm run build:seo

# Build VSIX + Chrome/Edge ZIP + Firefox AMO ZIP + 6 PNG store assets
npm run build:pkg
```

## License
MIT © 2026 Zhiqiang Li
