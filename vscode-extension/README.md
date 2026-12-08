# TimingLens for VS Code

**Zero-upload FPGA & ASIC Static Timing Analysis, IEEE 1364 `.vcd` Waveform Viewer, and SDC/XDC Linter — 100% offline inside VS Code.**

## Features
- **STA Timing Report Dashboard (`timinglens.openReport`)** parses Quartus TimeQuest, Vivado, OpenSTA / PrimeTime, and nextpnr reports. View available slack and Fmax metrics, clock and corner breakdowns, critical-path waterfalls, and timing diagnostics.
- **Before/After Timing Diff (`timinglens.diffReports`)**: Compare baseline vs pipelined/optimized runs to quantify `ΔWNS`, `ΔTNS`, `ΔFmax`, and endpoint improvements.
- **VCD Waveform Viewer (`timinglens.openVcd`)**: Inspect IEEE 1364 `.vcd` waveforms directly inside VS Code with cursor scrubbing and hex/binary/decimal bus formatting.
- **SDC / XDC Constraint Linter (`timinglens.lintSdc`)**: Catch missing I/O delays, missing clock uncertainty, unconstrained multi-clock CDC domains, and dangerous wildcard false paths before place-and-route.

## Privacy
100% local execution. Zero telemetry. Zero cloud uploads — safe for proprietary RTL and NDA silicon projects.
