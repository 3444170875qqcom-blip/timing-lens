#!/usr/bin/env node
/**
 * TimingLens — Comprehensive End-to-End Verification Suite
 * Verifies:
 *   - All 5 REAL Quartus TimeQuest .sta.rpt files (exact Fmax, WNS, TNS, WHS, Data Delay, corners)
 *   - Pipeline closure diffs (dot4_comb -> dot4_pipe1, dot4_comb -> dot4_pipe2, dot8_comb -> dot8_pipe1)
 *   - Vivado (Artix-7 MET & Zynq-7020 VIOLATED) parser + stage waterfalls + high-fanout diagnostics
 *   - OpenSTA / PrimeTime (Sky130 PicoRV32) parser
 *   - IEEE 1364 VCD parser (AXI-Stream + Async FIFO CDC) + cursor snapshots + SVG output
 *   - SDC / XDC linter (real timing.sdc + synthetic multi-clock CDC & wildcard false path)
 *   - CLI `ci-gate` exit codes (0 on pass, 1 on fail)
 *   - Stdio JSON-RPC 2.0 MCP Server handshake (`initialize`, `tools/list`, `tools/call`)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { detectTimingFormat, parseTimingReport } from "../src/lib/sta_parser.js";
import { parseVcd, getVcdSnapshotAt, renderVcdSvg, formatVcdValue } from "../src/lib/vcd_parser.js";
import { lintSdc } from "../src/lib/sdc_lint.js";
import { diffReports, diagnoseBottlenecks, exportCriticalPathSvg, exportMarkdownReport, exportSarif } from "../src/lib/analyzer.js";
import { samples as workbenchSamples } from "../landing/workbench_samples.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SAMPLES = path.join(ROOT, "samples");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err?.stack || err}`);
  }
}

function readSample(name) {
  return fs.readFileSync(path.join(SAMPLES, name), "utf8");
}

console.log("TimingLens Test Suite\n");

test("Landing page preserves both live Dodo checkout URLs", () => {
  const html = fs.readFileSync(path.join(ROOT, "landing", "index.html"), "utf8");
  for (const product of ["pdt_0NtZqCIC6RBJ2qKp5iE0V", "pdt_0NtZr8Dj6ZmlkQDWCvmgj"]) {
    assert.ok(html.includes(`href="https://checkout.dodopayments.com/buy/${product}?quantity=1"`), product);
  }
});

test("Landing workbench offers local report, waveform, and constraint inputs", () => {
  const html = fs.readFileSync(path.join(ROOT, "landing", "index.html"), "utf8");
  const accept = html.match(/<input\b[^>]*\btype="file"[^>]*\baccept="([^"]+)"/)?.[1];
  assert.deepEqual(accept?.split(","), [".sta.rpt", ".rpt", ".vcd", ".sdc", ".xdc"]);
  assert.match(html, /<button\b[^>]*>nextpnr ECP5 PicoRV32<\/button>/);
  assert.match(html, /<button\b[^>]*>Copy SARIF JSON<\/button>/);
});

test("Each one-click workbench sample contains the original local fixture", () => {
  const html = fs.readFileSync(path.join(ROOT, "landing", "index.html"), "utf8");
  const names = [...html.matchAll(/\bdata-sample="([^"]+)"/g)].map(([, name]) => name).sort();
  assert.deepEqual(names, Object.keys(workbenchSamples).sort());
  for (const name of names) {
    const source = gunzipSync(Buffer.from(workbenchSamples[name], "base64")).toString("utf8");
    assert.equal(source, readSample(name).replace(/\r\n/g, "\n"), name);
  }
});

// 1. All 5 real Quartus TimeQuest reports
const rDot4Comb = parseTimingReport(readSample("dot4_comb.sta.rpt"), { fileName: "dot4_comb.sta.rpt" });
const rDot4Pipe1 = parseTimingReport(readSample("dot4_pipe1.sta.rpt"), { fileName: "dot4_pipe1.sta.rpt" });
const rDot4Pipe2 = parseTimingReport(readSample("dot4_pipe2.sta.rpt"), { fileName: "dot4_pipe2.sta.rpt" });
const rDot8Comb = parseTimingReport(readSample("dot8_comb.sta.rpt"), { fileName: "dot8_comb.sta.rpt" });
const rDot8Pipe1 = parseTimingReport(readSample("dot8_pipe1.sta.rpt"), { fileName: "dot8_pipe1.sta.rpt" });

test("Quartus dot4_comb.sta.rpt exact real metrics (79.09 MHz, -2.644 ns WNS, 13.002 ns delay)", () => {
  assert.equal(rDot4Comb.vendor, "quartus");
  assert.equal(rDot4Comb.designName, "dot4_comb");
  assert.equal(rDot4Comb.devicePart, "EP4CE6F17C8");
  assert.equal(rDot4Comb.corners.length, 3);
  assert.equal(rDot4Comb.clocks.length, 1);
  assert.equal(rDot4Comb.clocks[0].periodNs, 10);
  assert.equal(rDot4Comb.clocks[0].freqMhz, 100);
  assert.equal(rDot4Comb.summary.fmaxMhz, 79.09);
  assert.equal(rDot4Comb.summary.restrictedFmaxMhz, 79.09);
  assert.equal(rDot4Comb.summary.wns, -2.644);
  assert.equal(rDot4Comb.summary.tns, -35.478);
  assert.equal(rDot4Comb.summary.status, "VIOLATED");
  assert.ok(rDot4Comb.summary.failingEndpoints > 0);
  const worst = rDot4Comb.paths.find((p) => p.type === "setup");
  assert.equal(worst.from, "a0[3]");
  assert.equal(worst.to, "y[15]~reg0");
  assert.equal(worst.dataDelay, 13.002);
  assert.equal(worst.clockSkew, 2.49);
});

test("Quartus dot4_pipe1.sta.rpt exact real metrics (125.19 MHz, +2.012 ns WNS, MET)", () => {
  assert.equal(rDot4Pipe1.designName, "dot4_pipe1");
  assert.equal(rDot4Pipe1.summary.fmaxMhz, 125.19);
  assert.equal(rDot4Pipe1.summary.wns, 2.012);
  assert.equal(rDot4Pipe1.summary.tns, 0);
  assert.equal(rDot4Pipe1.summary.status, "MET");
  assert.equal(rDot4Pipe1.summary.failingEndpoints, 0);
  assert.equal(rDot4Pipe1.corners.length, 3);
});

test("Quartus dot4_pipe2.sta.rpt exact real metrics (106.18 MHz, +0.582 ns WNS, MET)", () => {
  assert.equal(rDot4Pipe2.designName, "dot4_pipe2");
  assert.equal(rDot4Pipe2.summary.fmaxMhz, 106.18);
  assert.equal(rDot4Pipe2.summary.wns, 0.582);
  assert.equal(rDot4Pipe2.summary.tns, 0);
  assert.equal(rDot4Pipe2.summary.status, "MET");
  const worst = rDot4Pipe2.paths.find((p) => p.type === "setup");
  assert.equal(worst.from, "y[12]~reg0");
  assert.equal(worst.to, "y[12]");
  assert.equal(worst.dataDelay, 4.822);
});

test("Quartus dot8_comb.sta.rpt exact real metrics (72.94 MHz, -3.710 ns WNS, 13.634 ns delay)", () => {
  assert.equal(rDot8Comb.designName, "dot8_comb");
  assert.equal(rDot8Comb.summary.fmaxMhz, 72.94);
  assert.equal(rDot8Comb.summary.wns, -3.71);
  assert.equal(rDot8Comb.summary.tns, -49.973);
  assert.equal(rDot8Comb.summary.status, "VIOLATED");
  const worst = rDot8Comb.paths.find((p) => p.type === "setup");
  assert.equal(worst.dataDelay, 13.634);
});

test("Quartus dot8_pipe1.sta.rpt exact real metrics (103.97 MHz, +0.382 ns WNS, 9.514 ns delay)", () => {
  assert.equal(rDot8Pipe1.designName, "dot8_pipe1");
  assert.equal(rDot8Pipe1.summary.fmaxMhz, 103.97);
  assert.equal(rDot8Pipe1.summary.wns, 0.382);
  assert.equal(rDot8Pipe1.summary.tns, 0);
  assert.equal(rDot8Pipe1.summary.status, "MET");
  const worst = rDot8Pipe1.paths.find((p) => p.type === "setup");
  assert.equal(worst.dataDelay, 9.514);
});

test("Diff proves real pipeline improvement on dot4_comb -> dot4_pipe1 and dot8_comb -> dot8_pipe1", () => {
  const d4 = diffReports(rDot4Comb, rDot4Pipe1);
  assert.equal(d4.verdict, "IMPROVED");
  assert.equal(d4.deltaWns, 4.656);
  assert.equal(d4.deltaFmaxMhz, 46.1);
  assert.ok(d4.deltaDataDelay < 0);

  const d8 = diffReports(rDot8Comb, rDot8Pipe1);
  assert.equal(d8.verdict, "IMPROVED");
  assert.equal(d8.deltaWns, 4.092);
  assert.equal(d8.deltaFmaxMhz, 31.03);
  assert.equal(d8.deltaDataDelay, -4.12);
});

test("Vivado Artix-7 SPI (MET) and Zynq-7020 AXI DMA (VIOLATED) parser + stage breakdown + diagnostics", () => {
  const spiText = readSample("vivado_artix7_spi.rpt");
  assert.equal(detectTimingFormat(spiText), "vivado");
  const rSpi = parseTimingReport(spiText, { fileName: "vivado_artix7_spi.rpt" });
  assert.equal(rSpi.vendor, "vivado");
  assert.equal(rSpi.designName, "spi_master_top");
  assert.equal(rSpi.summary.wns, 1.842);
  assert.equal(rSpi.summary.whs, 0.118);
  assert.equal(rSpi.summary.status, "MET");
  assert.equal(rSpi.clocks.length, 2);
  assert.ok(rSpi.paths[0].stages.length >= 8);
  assert.equal(rSpi.paths[0].levels, 6);

  const dma = parseTimingReport(readSample("vivado_zynq_axi_dma.rpt"), { fileName: "vivado_zynq_axi_dma.rpt" });
  assert.equal(dma.summary.wns, -1.426);
  assert.equal(dma.summary.tns, -28.914);
  assert.equal(dma.summary.failingEndpoints, 34);
  assert.equal(dma.summary.status, "VIOLATED");
  const diags = diagnoseBottlenecks(dma);
  assert.ok(diags.some((d) => d.category === "Routing Dominated"));
  assert.ok(diags.some((d) => d.category === "High Fanout Net"));
  const svg = exportCriticalPathSvg(dma);
  assert.ok(svg.startsWith("<svg") && svg.includes("CRITICAL PATH WATERFALL"));
});

test("OpenSTA / PrimeTime Sky130 PicoRV32 parser + Markdown export", () => {
  const text = readSample("opensta_sky130_picorv32.rpt");
  assert.equal(detectTimingFormat(text), "opensta");
  const r = parseTimingReport(text, { fileName: "opensta_sky130_picorv32.rpt" });
  assert.equal(r.vendor, "opensta");
  assert.equal(r.designName, "picorv32_top");
  assert.equal(r.summary.wns, 3.44);
  assert.equal(r.summary.whs, 0.23);
  assert.equal(r.summary.status, "MET");
  assert.ok(r.paths[0].stages.length >= 10);
  const md = exportMarkdownReport(r);
  assert.ok(md.includes("picorv32_top") && md.includes("PASS (MET)"));
});

test("VCD parser (AXI-Stream + Async FIFO CDC), cursor snapshots & SVG renderer", () => {
  const axis = parseVcd(readSample("axi_stream_handshake.vcd"));
  assert.equal(axis.timescale, "1ns");
  assert.equal(axis.signals.length, 6);
  assert.equal(axis.endTime, 100);
  const snap35 = getVcdSnapshotAt(axis, 35, "hex");
  const tdata = snap35.find((s) => s.name === "tdata");
  assert.equal(tdata.formatted, "0x1234");
  const svg = renderVcdSvg(axis, { cursorTime: 35, radix: "hex" });
  assert.ok(svg.startsWith("<svg") && svg.includes("0x1234") && svg.includes("0xCAFE"));

  const cdc = parseVcd(readSample("cdc_async_fifo.vcd"));
  assert.equal(cdc.signals.length, 6);
  const snap60 = getVcdSnapshotAt(cdc, 60, "bin");
  assert.equal(snap60.find((s) => s.name === "full").formatted, "1");
});

test("SDC/XDC linter parses real timing.sdc and catches CDC / wildcard false path risks", () => {
  const realLint = lintSdc(readSample("timing.sdc"));
  assert.equal(realLint.clocks.length, 1);
  assert.equal(realLint.clocks[0].periodNs, 10);
  assert.equal(realLint.clocks[0].freqMhz, 100);
  assert.equal(realLint.hasClockUncertainty, true);
  assert.equal(realLint.summary.errors, 0);

  const riskyLint = lintSdc(`
    create_clock -name sys_clk -period 5.0 [get_ports {sys_clk}]
    create_clock -name spi_clk -period 40.0 [get_ports {spi_clk}]
    set_false_path -from [all_inputs]
  `);
  assert.ok(riskyLint.diagnostics.some((d) => d.code === "SDC009")); // missing set_clock_groups
  assert.ok(riskyLint.diagnostics.some((d) => d.code === "SDC005")); // wildcard false path
  assert.ok(riskyLint.diagnostics.some((d) => d.code === "SDC008")); // missing clock uncertainty
});

test("CLI ci-gate exits 0 on dot4_pipe1 (MET) and exits 1 on dot4_comb (VIOLATED)", () => {
  const cliPath = path.join(ROOT, "bin", "timinglens.mjs");
  const passRun = spawnSync(process.execPath, [cliPath, "ci-gate", path.join(SAMPLES, "dot4_pipe1.sta.rpt"), "--min-wns", "0.0"], {
    encoding: "utf8",
  });
  assert.equal(passRun.status, 0);
  assert.ok(passRun.stdout.includes("CI-GATE PASSED"));

  const failRun = spawnSync(process.execPath, [cliPath, "ci-gate", path.join(SAMPLES, "dot4_comb.sta.rpt"), "--min-wns", "0.0"], {
    encoding: "utf8",
  });
  assert.equal(failRun.status, 1);
  assert.ok(failRun.stderr.includes("CI-GATE FAILED"));
});

test("MCP stdio JSON-RPC 2.0 handshake (initialize + tools/list + tools/call analyze & diff)", () => {
  const mcpPath = path.join(ROOT, "bin", "timinglens-mcp.mjs");
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "analyze_timing_report", arguments: { path: path.join(SAMPLES, "dot4_comb.sta.rpt") } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "diff_timing_reports", arguments: { base_path: path.join(SAMPLES, "dot4_comb.sta.rpt"), head_path: path.join(SAMPLES, "dot4_pipe1.sta.rpt") } } },
  ];
  const stdinPayload = requests.map((r) => JSON.stringify(r)).join("\n") + "\n";
  const run = spawnSync(process.execPath, [mcpPath], { input: stdinPayload, encoding: "utf8" });
  assert.equal(run.status, 0);
  const lines = run.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.equal(lines.length, 4);
  assert.equal(lines[0].result.serverInfo.name, "timinglens-mcp");
  const names = lines[1].result.tools.map((tool) => tool.name);
  for (const name of ["analyze_timing_report", "diff_timing_reports", "inspect_vcd", "lint_sdc", "timinglens_export_sarif"]) {
    assert.ok(names.includes(name), name);
  }
  const analyzed = JSON.parse(lines[2].result.content[0].text);
  assert.equal(analyzed.summary.fmaxMhz, 79.09);
  assert.equal(analyzed.summary.wns, -2.644);
  const diffed = JSON.parse(lines[3].result.content[0].text);
  assert.equal(diffed.verdict, "IMPROVED");
  assert.equal(diffed.deltaFmaxMhz, 46.1);
});

const ultrascale = `| Tool Version : Vivado v.2024.2
| Design : carry_pipe
| Device : xcvu9p-flga2104
    WNS(ns) TNS(ns) TNS Failing Endpoints TNS Total Endpoints WHS(ns) THS(ns)
    ------- ------- --------------------- ------------------- ------- -------
     -0.321  -0.321                     1                  64  -0.047  -0.047

  Slack (VIOLATED) : -0.321ns (required time - arrival time)
    Source:      pipe/launch_reg/C
    Destination: pipe/capture_reg/D
    Path Group: core_clk
    Path Type: Setup (Max at Slow Process Corner)
    Requirement: 3.000ns
    Data Path Delay: 3.210ns (logic 0.531ns (16.5%) route 2.679ns (83.5%))
    Logic Levels: 2 (CARRY8=1 LUT6=1)
    Location             Delay type                Incr(ns)  Path(ns)    Netlist Resource(s)
    -------------------------------------------------------------------
                         (clock core_clk fall edge)
    SLICE_X10Y33         FDRE                                      f pipe/launch_reg/C
    -------------------------------------------------------------------
    SLICE_X10Y33         FDRE (Prop_FDRE_C_Q)       0.081     0.081 f pipe/launch_reg/Q
                         net (fo=3, routed)        0.392     0.473   pipe/seed
    SLICE_X11Y34         CARRY8 (Prop_CARRY8_CI_CO[7])
                                                   0.326     0.799 r pipe/carry/CO[7]
                         net (fo=1, routed)        2.287     3.086   pipe/carry_hi
    SLR Crossing         SLR0 -> SLR1
    SLICE_X12Y128        LUT6 (Prop_LUT6_I2_O)      0.124     3.210 r pipe/check/O
    SLICE_X12Y128        FDRE                                      r pipe/capture_reg/D
    -------------------------------------------------------------------
                         (clock core_clk fall edge)
    SLICE_X12Y128        FDRE (Hold_FDRE_C_D)       0.052     0.052 r pipe/capture_reg/D
                         required time                      2.889

  Slack (VIOLATED) : -0.047ns (arrival time - required time)
    Source:      pipe/launch_reg/C
    Destination: pipe/short_reg/D
    Path Group: core_clk
    Path Type: Hold (Min at Fast Process Corner)
    Data Path Delay: 0.041ns
    Location             Delay type                Incr(ns)  Path(ns)    Netlist Resource(s)
    -------------------------------------------------------------------
    SLICE_X10Y33         FDRE (Prop_FDRE_C_Q)       0.031     0.031 r pipe/launch_reg/Q
                         net (fo=1, routed)        0.010     0.041   pipe/short
                         required time                      0.088
`;

test("Vivado UltraScale+ parses indented setup and hold paths across SLRs", () => {
  const report = parseTimingReport(ultrascale, { fileName: "ultrascale timing.rpt" });
  assert.equal(report.vendor, "vivado");
  assert.equal(report.devicePart, "xcvu9p-flga2104");
  assert.deepEqual([report.summary.wns, report.summary.whs, report.summary.status], [-0.321, -0.047, "VIOLATED"]);
  const [setup, hold] = report.paths;
  assert.deepEqual(setup.stages.map((stage) => stage.cell), ["FDRE", "net (fo=3)", "CARRY8", "net (fo=1)", "LUT6"]);
  assert.equal(setup.stages[2].incrNs, 0.326);
  assert.deepEqual([hold.type, hold.slack, hold.dataDelay, hold.stages.length], ["hold", -0.047, 0.041, 2]);
});

test("Vivado missing setup columns preserve negative hold WNS and hold-only status", () => {
  const report = parseTimingReport(ultrascale.split("  Slack")[0].replace("-0.321  -0.321                     1                  64", "    NA      NA                    NA                  NA"));
  assert.deepEqual([report.summary.wns, report.summary.whs, report.summary.status], [null, -0.047, "VIOLATED"]);
});

test("nextpnr ECP5 PicoRV32 uses final fmax, setup slack and cell/routing stages", () => {
  const fileName = "nextpnr_ecp5_picorv32.rpt";
  const text = readSample(fileName);
  assert.equal(detectTimingFormat(text), "nextpnr");
  const report = parseTimingReport(text, { fileName });
  assert.equal(report.vendor, "nextpnr");
  assert.equal(report.tool, "nextpnr");
  assert.deepEqual([report.fmaxMHz, report.targetMHz, report.wnsNs, report.status], [72.1, 75, -0.536, "VIOLATED"]);
  assert.equal(report.summary.whs, null);
  assert.equal(report.summary.tns, null);
  assert.equal(report.criticalPath, report.paths[0]);
  assert.deepEqual(report.stages.map((stage) => stage.kind), ["cell", "net", "cell", "net", "cell", "net", "cell"]);
  assert.deepEqual([report.criticalPath.dataDelay, report.criticalPath.logicDelay, report.criticalPath.routeDelay], [13.87, 1.08, 12.79]);
  assert.equal(report.criticalPath.to, "picorv32.reg_out_TRELLIS_FF_Q.DI");
  assert.deepEqual(report.maxDelays.map(({ delayNs }) => delayNs), [3.07, 4.96]);
  assert.ok(report.diagnostics.some((d) => d.category === "Setup Violation"));
});

test("nextpnr recognizes architecture variants and keeps distinct clock targets", () => {
  for (const variant of ["ice40", "ecp5", "gowin", "himbaechel"]) {
    const report = parseTimingReport(`nextpnr-${variant}\n` + [
      "Info: Max frequency for clock 'slow': 50.00 MHz (PASS at 40.00 MHz)",
      "Warning: Max frequency for clock 'fast': 100.00 MHz (FAIL at 125.00 MHz)",
    ].join("\n"));
    assert.equal(report.vendor, "nextpnr");
    assert.deepEqual([report.summary.fmaxMhz, report.summary.wns, report.targetMHz, report.status], [50, -2, 125, "VIOLATED"]);
    assert.deepEqual(report.clocks.map((clock) => [clock.name, clock.freqMhz]), [["slow", 40], ["fast", 125]]);
  }
});

test("nextpnr same-edge and half-cycle setup paths use the relevant clock window", () => {
  const text = `Info: Critical path report for clock 'clk' (posedge -> negedge):
Info:   clk-to-q  1.00  1.00 Source launch.Q
Info:    routing  3.00  4.00 Net sig (1,2) -> (2,3)
Info:                           Sink capture.D
Info: Max frequency for clock 'clk': 125.00 MHz (PASS at 100.00 MHz)`;
  const report = parseTimingReport(text);
  assert.deepEqual([report.criticalPath.relationship, report.criticalPath.slack, report.summary.wns], [5, 1, 1]);
});

test("nextpnr parses asynchronous-only delay without inventing constrained slack", () => {
  const text = `  Info: Critical path report for cross-domain path '<async>' -> '<async>':
  Info:      source  0.00  0.00 Source input.O
  Info:     routing  1.31  1.31 Net pin_route
  Info:                           Sink output.I
  Info: 0.00 ns logic, 1.31 ns routing
  Info: Max delay <async> -> <async>: 1.31 ns`;
  const report = parseTimingReport(text);
  assert.deepEqual([report.tool, report.summary.wns, report.status], ["nextpnr", null, "UNKNOWN"]);
  assert.deepEqual([report.criticalPath.type, report.criticalPath.dataDelay, report.criticalPath.to], ["cross-domain", 1.31, "output.I"]);
  assert.match(exportCriticalPathSvg(report, { pathType: "cross-domain" }), /CRITICAL PATH WATERFALL.*\n.*output\.I/);
  assert.equal(report.maxDelays[0].delayNs, 1.31);
  assert.deepEqual(verifySarif(exportSarif(report)), []);
});

test("Empty and truncated STA reports keep missing timing unverified", () => {
  for (const input of ["", null, "unrecognized report", "Vivado v.2024.2", "nextpnr-ecp5", "Quartus Prime"]) {
    const report = parseTimingReport(input);
    assert.deepEqual([report.summary.wns, report.summary.whs, report.summary.status], [null, null, "UNKNOWN"]);
    assert.deepEqual(report.paths, []);
  }
});

test("VCD inline dumpvars and value changes preserve scopes, aliases and 4-state buses", () => {
  const waveform = parseVcd(`$scope module top $end $scope module child $end
  $var wire 8 ! bus [7:0] $end $upscope $end
  $var wire 8 ! alias [7:0] $end $var wire 1 ? flag $end
  $upscope $end $enddefinitions $end
  $dumpvars bXXXXZZZZ ! Z? $end
  #4 bZ ! X? $comment #100 b0 ! $end
  #7 b10 ! 1?`);
  assert.deepEqual(waveform.signals.map((s) => s.fullPath), ["top.child.bus", "top.alias", "top.flag"]);
  assert.deepEqual(waveform.timestamps, [0, 4, 7]);
  assert.deepEqual(getVcdSnapshotAt(waveform, 0, "bin").map((s) => s.formatted), ["0bxxxxzzzz", "0bxxxxzzzz", "z"]);
  assert.deepEqual(getVcdSnapshotAt(waveform, 0, "hex").map((s) => s.formatted), ["0xXZ", "0xXZ", "z"]);
  assert.equal(getVcdSnapshotAt(waveform, 0, "dec")[0].formatted, "X");
  assert.equal(getVcdSnapshotAt(waveform, 4, "dec")[0].formatted, "Z");
  assert.deepEqual(getVcdSnapshotAt(waveform, 7, "dec").map((s) => s.formatted), ["2", "2", "1"]);
});

test("VCD handles empty, clipped declarations, and a final incomplete vector", () => {
  assert.deepEqual(parseVcd("").signals, []);
  assert.deepEqual(parseVcd("$scope module top $end $var wire 4 !").signals, []);
  const vcd = parseVcd("$var wire 65 ! bus $end $enddefinitions $end\n#1 b1 ! #2 b11");
  assert.deepEqual(vcd.signals[0].transitions, [{ time: 1, value: "1" }]);
  assert.equal(vcd.endTime, 2);
  assert.equal(formatVcdValue("1".repeat(65), 65, "dec"), "36893488147419103231");
  assert.equal(formatVcdValue("z1", 4, "dec"), "X");
});

const clocks = ["sys", "spi", "audio"].map((name) => `create_clock -name ${name} -period 10 [get_ports ${name}]`);
const lintClocks = (constraints, count = 2) => lintSdc([...clocks.slice(0, count), constraints].join("\n"));

test("SDC suppresses CDC warnings for asynchronous and logically exclusive clock groups", () => {
  for (const mode of ["asynchronous", "logically_exclusive"]) {
    const report = lintClocks(`set_clock_groups -${mode} -group [get_clocks {sys}] -group [get_clocks spi]`);
    assert.deepEqual(report.diagnostics.map((d) => d.code), ["SDC003", "SDC004", "SDC008"]);
  }
  assert.ok(!lintClocks("set_clock_groups -asynchronous -group {sys spi} -group audio\nset_false_path -from [get_clocks sys] -to [get_clocks spi]\nset_false_path -from [get_clocks spi] -to [get_clocks sys]", 3).diagnostics.some((d) => d.code === "SDC009"));
});

test("SDC accepts a declared clock-to-clock false path and still warns about other pairs", () => {
  const forward = "set_false_path -from [get_clocks {sys}] -to [get_clocks spi]";
  const reverse = "set_false_path -from [get_clocks spi] -to [get_clocks sys]";
  assert.ok(!lintClocks(forward).diagnostics.some((d) => d.code === "SDC009"));
  assert.ok(!lintClocks(`${forward}\n${reverse}`).diagnostics.some((d) => d.code === "SDC009"));
  assert.match(lintClocks(`${forward}\n${reverse}`, 3).diagnostics.find((d) => d.code === "SDC009").message, /audio/);
});

test("SDC catches a bare wildcard and only recognizes full setup/hold CDC exceptions", () => {
  const report = lintClocks("set_false_path -from *\nset_false_path -setup -from [get_clocks {sys spi}] -to [get_clocks {sys spi}]");
  assert.deepEqual(report.diagnostics.map((d) => d.code), ["SDC005", "SDC003", "SDC004", "SDC008", "SDC009"]);
});

function verifySarif(sarif) {
  const keys = (object, expected) => assert.deepEqual(Object.keys(object).sort(), expected.split(" ").sort());
  keys(sarif, "$schema version runs");
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.$schema, "https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/schemas/sarif-schema-2.1.0.json");
  assert.equal(sarif.runs.length, 1);
  keys(sarif.runs[0], "tool results");
  keys(sarif.runs[0].tool, "driver");
  const [{ tool: { driver }, results }] = sarif.runs;
  keys(driver, "name rules");
  assert.equal(driver.name, "TimingLens");
  assert.ok(Array.isArray(results));
  assert.ok(Array.isArray(driver.rules));
  for (const rule of driver.rules) {
    keys(rule, "id shortDescription");
    keys(rule.shortDescription, "text");
    assert.match(rule.id, /^(?:STA_(?:SETUP|HOLD)|SDC\d{3})$/);
    assert.ok(rule.shortDescription.text.trim());
  }
  assert.equal(new Set(driver.rules.map((rule) => rule.id)).size, driver.rules.length);
  for (const result of results) {
    keys(result, "ruleId ruleIndex level message locations");
    assert.ok(Number.isInteger(result.ruleIndex) && result.ruleIndex >= 0);
    assert.equal(driver.rules[result.ruleIndex].id, result.ruleId);
    assert.match(result.level, /^(error|warning|note)$/);
    keys(result.message, "text");
    assert.ok(result.message.text.trim());
    assert.equal(result.locations.length, 1);
    keys(result.locations[0], "physicalLocation");
    keys(result.locations[0].physicalLocation, "artifactLocation region");
    const { artifactLocation, region } = result.locations[0].physicalLocation;
    keys(artifactLocation, "uri");
    assert.match(artifactLocation.uri, /^(?:[^\\\s#%]|%[0-9a-fA-F]{2})+$/);
    keys(region, "startLine");
    assert.ok(Number.isSafeInteger(region.startLine) && region.startLine > 0);
  }
  return results;
}

test("SARIF 2.1.0 maps timing and lint findings to rules, severity, URI and line", () => {
  const report = parseTimingReport(ultrascale, { fileName: "reports/ultrascale timing.rpt" });
  const lint = lintSdc("# constraints\nset_false_path -from *", { fileName: "constraints/top #1.xdc" });
  const results = verifySarif(JSON.parse(JSON.stringify(exportSarif(report, lint))));
  assert.deepEqual(results.map((r) => [r.ruleId, r.level, r.locations[0].physicalLocation.artifactLocation.uri]), [
    ["STA_SETUP", "error", "reports/ultrascale%20timing.rpt"],
    ["STA_HOLD", "error", "reports/ultrascale%20timing.rpt"],
    ["SDC005", "warning", "constraints/top%20%231.xdc"],
    ["SDC002", "error", "constraints/top%20%231.xdc"],
  ]);
  const slackLines = ultrascale.split("\n").flatMap((line, index) => line.trim().startsWith("Slack") ? [index + 1] : []);
  assert.deepEqual(results.map((r) => r.locations[0].physicalLocation.region.startLine), [...slackLines, 2, 1]);
  assert.deepEqual(verifySarif(exportSarif(rDot4Pipe1)), []);
});

test("SARIF checks reject a zero-based region and a missing result message", () => {
  const document = exportSarif(rDot4Comb);
  const [result] = document.runs[0].results;
  result.locations[0].physicalLocation.region.startLine = 0;
  assert.throws(() => verifySarif(document), assert.AssertionError);
  result.locations[0].physicalLocation.region.startLine = 1;
  delete result.message.text;
  assert.throws(() => verifySarif(document), assert.AssertionError);
});

test("Distributed ESM engines are byte-identical to the canonical source", () => {
  const engineFiles = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter((file) => file.endsWith(".js")).sort();
  const canonical = engineFiles("src/lib");
  assert.deepEqual(canonical, ["analyzer.js", "sdc_lint.js", "sta_parser.js", "vcd_parser.js"]);
  for (const dir of ["extension/lib", "landing/engine", "vscode-extension/lib"]) {
    assert.deepEqual(engineFiles(dir), canonical);
    for (const file of canonical) {
      assert.deepEqual(fs.readFileSync(path.join(ROOT, dir, file)), fs.readFileSync(path.join(ROOT, "src/lib", file)), `${dir}/${file}`);
    }
  }
});

test("CLI writes SARIF for failing ci-gate and for both lint command spellings", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "timinglens-test-"));
  try {
    const cli = path.join(ROOT, "bin", "timinglens.mjs");
    const output = path.join(dir, "findings.sarif");
    const run = (args) => spawnSync(process.execPath, [cli, ...args], { cwd: ROOT, encoding: "utf8" });
    assert.equal(run(["ci-gate", "samples/dot4_comb.sta.rpt", "--sarif", output]).status, 1);
    const [timingFinding] = verifySarif(JSON.parse(fs.readFileSync(output, "utf8")));
    assert.equal(timingFinding.ruleId, "STA_SETUP");
    assert.equal(timingFinding.locations[0].physicalLocation.artifactLocation.uri, "samples/dot4_comb.sta.rpt");
    for (const subcommand of ["sdc-lint", "lint-sdc"]) {
      fs.unlinkSync(output);
      assert.equal(run([subcommand, "samples/timing.sdc", "--sarif", output]).status, 0);
      verifySarif(JSON.parse(fs.readFileSync(output, "utf8")));
    }
    assert.equal(run(["sdc-lint", "samples/timing.sdc", "--sarif"]).status, 2);
    const failedWrite = run(["sdc-lint", "samples/timing.sdc", "--sarif", dir]);
    assert.equal(failedWrite.status, 2);
    assert.match(failedWrite.stderr, /Error writing SARIF/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP SARIF tool combines local timing and inline lint findings", () => {
  const mcp = path.join(ROOT, "bin", "timinglens-mcp.mjs");
  const args = { report_path: "samples/nextpnr_ecp5_picorv32.rpt", sdc_content: "set_false_path -from *" };
  const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "timinglens_export_sarif", arguments: args } }) + "\n";
  const run = spawnSync(process.execPath, [mcp], { cwd: ROOT, input, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const response = JSON.parse(run.stdout);
  assert.ok(response.result, run.stdout);
  const findings = verifySarif(JSON.parse(response.result.content[0].text));
  assert.deepEqual(findings.map((r) => r.ruleId), ["STA_SETUP", "SDC005", "SDC002"]);
});

test("diffReports marks MET -> VIOLATED (hold regression despite higher WNS) as REGRESSED", () => {
  const baseText = fs.readFileSync(path.join(ROOT, "samples/vivado_artix7_spi.rpt"), "utf8");
  const headText = baseText.replace(
    /1\.842\s+0\.000\s+0\s+1428\s+0\.118\s+0\.000\s+0\s+1428/,
    "2.010        0.000                      0                 1428       -0.110       -0.330                      3                 1428"
  );
  const base = parseTimingReport(baseText, { fileName: "base.rpt" });
  const head = parseTimingReport(headText, { fileName: "head.rpt" });
  assert.equal(base.summary.status, "MET");
  assert.equal(head.summary.status, "VIOLATED");
  assert.equal(head.summary.setupFailingEndpoints, 0);
  assert.equal(head.summary.holdFailingEndpoints, 3);
  const diff = diffReports(base, head);
  assert.equal(diff.verdict, "REGRESSED");
});

test("Chrome extension manifest v0.5.2 omits unused storage permission", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "extension/manifest.json"), "utf8"));
  assert.equal(manifest.version, "0.5.2");
  assert.ok(!manifest.permissions.includes("storage"));
  assert.deepEqual(manifest.permissions, ["sidePanel", "activeTab", "scripting"]);
});

test("MCP query_vcd_events detects x/z glitches and exact transition timestamps", () => {
  const mcp = path.join(ROOT, "bin", "timinglens-mcp.mjs");
  const vcdText = "$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 4 \" bus $end\n$upscope $end\n$enddefinitions $end\n#0\n0!\nb0000 \"\n#10\n1!\nbx01z \"\n#20\n0!\nb1010 \"\n";
  const input = JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "query_vcd_events", arguments: { content: vcdText, detect_xz: true } } }) + "\n";
  const run = spawnSync(process.execPath, [mcp], { cwd: ROOT, input, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const res = JSON.parse(JSON.parse(run.stdout).result.content[0].text);
  assert.equal(res.xzEventCount, 1);
  assert.equal(res.xzEvents[0].time, 10);
  assert.equal(res.xzEvents[0].signal, "tb.bus");
  assert.equal(res.xzEvents[0].to, "x01z");
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
