---
name: timinglens
description: CLI-first zero-upload local FPGA/ASIC Static Timing Analysis (Quartus .sta.rpt, Vivado, OpenSTA, nextpnr), 4-state VCD x/z glitch & edge event scanner, SDC/XDC linter, and SARIF 2.1.0 CI gate. Zero persistent MCP overhead; optional stdio MCP included.
---

# TimingLens Agent Skill (CLI-First, Zero Context Overhead)

Prefer calling the lightweight CLI directly (`--json`) so you spend **0 persistent context tokens** on tool schemas. Never estimate WNS/Fmax or visually scan large `.sta.rpt`/`.vcd` files with an LLM.

## CLI Commands (Recommended for Coding Agents)
```bash
# Parse Quartus / Vivado / OpenSTA / nextpnr timing report into exact JSON
node bin/timinglens.mjs analyze <report.sta.rpt> --json

# Compare baseline vs head build (never marks MET -> VIOLATED as IMPROVED)
node bin/timinglens.mjs diff <base.rpt> <head.rpt> --json

# Deterministically scan .vcd for x/z glitches and exact signal transition timestamps
node bin/timinglens.mjs vcd-events <sim.vcd> --signal <name> --json

# Lint SDC/XDC constraints (or emit SARIF 2.1.0)
node bin/timinglens.mjs sdc-lint <constraints.sdc> --json
node bin/timinglens.mjs ci-gate <head.rpt> --base <base.rpt> --min-wns 0.0 --sarif timing.sarif
```

## Optional Stdio MCP (`bin/timinglens-mcp.mjs`)
Exposes the same 6 deterministic tools (`analyze_timing_report`, `diff_timing_reports`, `inspect_vcd`, `query_vcd_events`, `lint_sdc`, `timinglens_export_sarif`) over JSON-RPC 2.0 when an MCP host cannot run shell commands.
