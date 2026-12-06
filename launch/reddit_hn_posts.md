# TimingLens v0.5.0 — Community Launch Posts (r/FPGA, r/ASIC, Hacker News)

## 1. Show HN
**Title**: Show HN: TimingLens – Zero-upload FPGA/ASIC STA parser, VCD viewer, and MCP server

**Body**:
I built TimingLens, a zero-dependency, 100% local toolkit for inspecting Intel Quartus TimeQuest (`.sta.rpt`), AMD Vivado (`report_timing_summary`), and OpenSTA/PrimeTime reports, IEEE 1364 `.vcd` waveforms, and `.sdc/.xdc` constraints.

Why:
- Commercial EDA timing reports are 250 KB–50 MB ASCII dumps, and NDA silicon projects cannot upload netlist node names to cloud AI tools.
- Opening GTKWave or full Vivado/Quartus GUIs just to check why a PR regressed WNS slows down iteration.

What it ships (all from one pure ESM core, MIT licensed):
- VS Code / Open VSX extension (`.vsix`) with critical-path waterfall SVG, before/after diff, VCD scrubber, and SDC linter
- Edge & Firefox Side Panel to click "Analyze Page" on raw GitHub/CI timing logs
- CLI + GitHub Action (`timinglens ci-gate head.rpt --min-wns 0.0`) that exits 1 on violations and writes a Markdown Job Summary
- Zero-dependency stdio JSON-RPC 2.0 MCP server (`timinglens-mcp`) so Claude Code / Cursor / Codex can query exact WNS/Fmax/VCD values locally without hallucinating numbers

Verified against 5 real Intel Cyclone IV E (`EP4CE6F17C8`) Quartus builds (`dot4_comb` 79.09 MHz / -2.644 ns → `dot4_pipe1` 125.19 MHz / +2.012 ns).

Repo & live offline tools: https://3444170875qqcom-blip.github.io/timing-lens/

---

## 2. r/FPGA Post
**Title**: [Open Source] TimingLens: Local Quartus/Vivado/OpenSTA report analyzer, VCD waveform viewer, SDC linter, and CI timing gate (VS Code + CLI + MCP)

**Body**:
Built a zero-upload tool to speed up RTL timing closure loops without opening the full Quartus/Vivado GUI every time:
1. Parses multi-corner Quartus `.sta.rpt` (Slow 85C, Slow 0C, Fast 0C), Vivado `report_timing_summary` (LUT/CARRY4 + routing vs logic split + fanout hotspots), and OpenSTA.
2. Diffs baseline vs pipelined runs (`dot4_comb` 79.09 MHz → `dot4_pipe1` 125.19 MHz, +4.656 ns WNS).
3. Includes an IEEE 1364 `.vcd` viewer (zoom + cursor + Hex/Bin/Dec) and an SDC/XDC linter that flags missing clock uncertainty, multi-clock CDC without `set_clock_groups`, and wildcard `set_false_path`.
4. Ships as a VS Code extension, Edge/Firefox side panel, GitHub Action CI gate, and local MCP server.

MIT licensed, zero npm dependencies, zero telemetry. Feedback welcome — especially real Vivado UltraScale+ or Lattice Radiant `.twr` samples if you want them supported in v0.6!
