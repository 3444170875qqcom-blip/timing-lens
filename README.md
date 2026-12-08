# TimingLens v0.5.1

**Zero-upload, zero-dependency FPGA & ASIC Static Timing Analysis (Quartus, Vivado, OpenSTA, and nextpnr), IEEE 1364 `.vcd` Waveform Viewer, SDC/XDC Constraint Linter, Stdio MCP Server, and CI Regression Gate.**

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
- **VS Code & Open VSX (`dist/timinglens-v0.5.1.vsix`)**: Right-click any `.rpt`, `.vcd`, `.sdc`, or `.xdc` file for interactive Webview waterfalls, diff tables, waveforms, and lint panels.
- **Edge Add-ons & Firefox AMO (`dist/timinglens-v0.5.1-chrome-edge.zip`, `dist/timinglens-v0.5.1-firefox-amo.zip`)**: Side Panel extension with drag-drop and one-click "Analyze Page" on raw GitHub/CI timing logs.
- **CLI (`bin/timinglens.mjs`)** supports `analyze`, `diff`, `vcd`, `sdc-lint` (alias `lint-sdc`), and `ci-gate`.
- **MCP Server (`bin/timinglens-mcp.mjs`)** exposes `analyze_timing_report`, `diff_timing_reports`, `inspect_vcd`, `lint_sdc`, and `timinglens_export_sarif` over stdio.
- **GitHub Marketplace Action (`action.yml`)** writes a Markdown job summary and accepts an optional `sarif` output path. A subsequent workflow step can submit the file to GitHub Code Scanning.

## Quick Start
```bash
# Run the offline parser, CLI, and MCP tests
npm test

# Analyze a report or export critical-path SVG
node bin/timinglens.mjs analyze samples/dot4_comb.sta.rpt --svg critical.svg

# Compare baseline vs pipelined RTL
node bin/timinglens.mjs diff samples/dot4_comb.sta.rpt samples/dot4_pipe1.sta.rpt --md

# Gate CI builds (exits 1 if WNS < 0.0 ns)
node bin/timinglens.mjs ci-gate samples/dot4_pipe1.sta.rpt --base samples/dot4_comb.sta.rpt --min-wns 0.0

# Write SARIF 2.1.0 even when the timing gate exits 1
node bin/timinglens.mjs ci-gate samples/nextpnr_ecp5_picorv32.rpt --sarif timing.sarif
node bin/timinglens.mjs sdc-lint samples/timing.sdc --sarif constraints.sarif

# Build 12 standalone pSEO tool pages + sitemap.xml
npm run build:seo

# Build VSIX + Chrome/Edge ZIP + Firefox AMO ZIP + 6 PNG store assets
npm run build:pkg
```

The PicoRV32 fixture illustrates the nextpnr ECP5 text format. TimingLens uses the final frequency per clock and derives setup slack from its achieved frequency and target. Hold slack and TNS are reported as unavailable.

## License
MIT © 2026 Zhiqiang Li
