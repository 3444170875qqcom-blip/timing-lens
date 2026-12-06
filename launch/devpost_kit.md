# TimingLens v0.5.0 — Devpost / Hackathon Submission Kit

## Tagline (60 chars)
Zero-upload FPGA/ASIC STA, VCD waveform & SDC CI toolkit

## Inspiration
Hardware and FPGA engineers still grep 300 KB ASCII `.sta.rpt` files by hand and cannot paste NDA timing paths into cloud AI tools. TimingLens brings software-grade diffing, visual waterfalls, waveform scrubbing, and CI gating to RTL workflows — 100% offline.

## What It Does
- **Unified STA Engine**: Auto-detects Intel Quartus TimeQuest, AMD Vivado, and OpenSTA/PrimeTime into one normalized JSON schema with multi-corner sign-off, bottleneck diagnostics, and dark-blueprint SVG waterfalls.
- **VCD Waveform Viewer**: Parses IEEE 1364 `.vcd` dumps with hierarchical scopes, cursor readout, zoom, and Hex/Bin/Dec bus decoding.
- **SDC/XDC Linter**: Catches missing I/O delays, missing clock uncertainty, unconstrained multi-clock CDC domains, and risky wildcard false paths.
- **Everywhere Execution**: VS Code / Open VSX `.vsix`, Edge & Firefox Side Panel, Node CLI, GitHub Action CI gate, and Stdio MCP Server for AI coding agents.

## Real Silicon Proof
Tested on 5 real Intel Cyclone IV E (`EP4CE6F17C8`) Quartus TimeQuest builds:
- `dot4_comb` (79.09 MHz, WNS `-2.644 ns`, Data Delay `13.002 ns`) → `dot4_pipe1` (125.19 MHz, WNS `+2.012 ns`, `+58.3%` Fmax)
- `dot8_comb` (72.94 MHz, WNS `-3.710 ns`) → `dot8_pipe1` (103.97 MHz, WNS `+0.382 ns`, `-4.120 ns` critical delay)

## Built With
Pure ES Modules (Node.js 24, zero external runtime dependencies), VS Code Webview API, WebExtensions MV3 (Side Panel + Sidebar Action), JSON-RPC 2.0 MCP, SVG, GitHub Actions.
