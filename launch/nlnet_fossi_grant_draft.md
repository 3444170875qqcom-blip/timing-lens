# NLnet / FOSSi Foundation Open-Source Silicon Grant Draft — TimingLens

## Project Title
**TimingLens: Open-Source, Zero-Dependency Local Timing Analysis, VCD Inspection & CI Regression Toolkit for Open Silicon (OpenSTA / OpenLane / FPGA)**

## Abstract
Open-source RTL and silicon flows (OpenLane, OpenSTA, Yosys, Verilator, Icarus Verilog) generate critical timing reports and VCD waveforms, yet lack a lightweight, unified, IDE- and CI-native visualization and regression-gating layer. TimingLens provides a pure-ESM, zero-dependency, MIT-licensed core that unifies OpenSTA, Quartus TimeQuest, and Vivado reports alongside IEEE 1364 VCD waveform rendering and SDC constraint linting across VS Code/Open VSX, browsers, CLI, GitHub Actions, and local MCP servers.

## Problem Statement
1. **Fragmented Formats**: Engineers working across open-source ASIC flows (Sky130/GF180MCU via OpenSTA) and FPGA prototypes (Quartus/Vivado) maintain ad-hoc regex scripts to extract WNS/TNS/Fmax.
2. **Slow Feedback Loops**: Heavy desktop GUIs slow down quick PR reviews and CI artifact triage.
3. **Confidentiality**: Commercial and academic tapeout designs cannot use cloud-hosted timing analyzers or cloud LLM wrappers.

## Working Prototype (v0.5.0 — Already Built & Verified)
- Pure ESM zero-dependency parser verified on 5 real Quartus builds (`EP4CE6F17C8`), Vivado Artix-7/Zynq reports, OpenSTA Sky130 PicoRV32, AXI-Stream & Async FIFO VCDs, and SDC files.
- Packaged `.vsix` (Open VSX + VS Code), Firefox AMO & Edge Add-ons ZIPs, CLI `ci-gate`, GitHub Action, and stdio MCP server.

## Proposed Grant Milestones (6 Months · €25,000)
- **M1**: Streaming parser for >500 MB OpenSTA / PrimeTime / FST waveforms (WebAssembly / zero-copy chunking).
- **M2**: Full OpenLane 2 / LibreLane multi-corner sign-off dashboard (`nom_tt`, `min_ff`, `max_ss`) + SARIF export for GitHub Code Scanning.
- **M3**: Open-source FPGA router support (`nextpnr` / Lattice Radiant / Gowin timing reports) + formal SDC/CDC rule pack.
- **M4**: Public regression benchmark suite + documentation + FOSSi community workshops.
