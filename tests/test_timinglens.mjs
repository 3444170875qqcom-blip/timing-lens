#!/usr/bin/env node
/**
 * TimingLens v0.5.0 — Comprehensive End-to-End Verification Suite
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
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { detectTimingFormat, parseTimingReport } from "../src/lib/sta_parser.js";
import { parseVcd, getVcdSnapshotAt, renderVcdSvg } from "../src/lib/vcd_parser.js";
import { lintSdc } from "../src/lib/sdc_lint.js";
import { diffReports, diagnoseBottlenecks, exportCriticalPathSvg, exportMarkdownReport } from "../src/lib/analyzer.js";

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

console.log("TimingLens v0.5.0 Test Suite\n");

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
  assert.equal(lines[1].result.tools.length, 4);
  const analyzed = JSON.parse(lines[2].result.content[0].text);
  assert.equal(analyzed.summary.fmaxMhz, 79.09);
  assert.equal(analyzed.summary.wns, -2.644);
  const diffed = JSON.parse(lines[3].result.content[0].text);
  assert.equal(diffed.verdict, "IMPROVED");
  assert.equal(diffed.deltaFmaxMhz, 46.1);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
