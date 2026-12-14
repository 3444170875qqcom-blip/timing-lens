#!/usr/bin/env node
/**
 * TimingLens CLI — Zero-dependency local STA / VCD / SDC / CI-Gate tool
 *
 * Commands:
 *   timinglens analyze <file.rpt> [--json] [--md] [--svg <out.svg>]
 *   timinglens diff <base.rpt> <head.rpt> [--json] [--md]
 *   timinglens vcd <file.vcd> [--svg <out.svg>] [--radix hex|bin|dec] [--at <time>] [--json]
 *   timinglens sdc-lint <file.sdc> [--json] [--sarif <out.sarif>]
 *   timinglens ci-gate <file.rpt> --min-wns <num> [--min-whs <num>] [--base <base.rpt>] [--summary <path>] [--sarif <out.sarif>]
 */

import fs from "node:fs";
import path from "node:path";
import { parseTimingReport } from "../src/lib/sta_parser.js";
import { parseVcd, getVcdSnapshotAt, renderVcdSvg } from "../src/lib/vcd_parser.js";
import { lintSdc } from "../src/lib/sdc_lint.js";
import {
  diffReports,
  diagnoseBottlenecks,
  exportCriticalPathSvg,
  exportMarkdownReport,
  exportJsonSummary,
  exportSarif,
} from "../src/lib/analyzer.js";

const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function readInput(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    console.error(`Error: file not found: ${abs}`);
    process.exit(2);
  }
  const repoRoot = process.env.GITHUB_WORKSPACE || process.cwd();
  return { text: fs.readFileSync(abs, "utf8"), fileName: path.basename(abs), sourcePath: path.relative(repoRoot, abs) };
}

function writeSarif(outputPath, report, lint) {
  if (outputPath !== undefined) {
    const contents = `${JSON.stringify(exportSarif(report, lint), null, 2)}\n`;
    try {
      fs.writeFileSync(path.resolve(outputPath), contents, "utf8");
    } catch (error) {
      console.error(`Error writing SARIF: ${error.message}`);
      process.exit(2);
    }
  }
}

function printHelp() {
  console.log(`TimingLens v${version} — Zero-Upload FPGA & ASIC Timing/VCD/SDC Analyzer

Usage:
  timinglens analyze <file.rpt> [--json] [--md] [--svg out.svg]
  timinglens diff <base.rpt> <head.rpt> [--json] [--md]
  timinglens vcd <file.vcd> [--svg out.svg] [--radix hex|bin|dec] [--at <time>] [--json]
  timinglens vcd-events <file.vcd> [--signal <name>] [--no-xz] [--start <t>] [--end <t>] [--limit <n>] [--json]
  timinglens sdc-lint <file.sdc> [--json] [--sarif <out.sarif>]  (alias: lint-sdc)
  timinglens ci-gate <file.rpt> --min-wns <ns> [--min-whs <ns>] [--base <base.rpt>] [--summary <file.md>] [--sarif <out.sarif>]
`);
}

function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];

  if (!cmd || cmd === "-h" || cmd === "--help" || flags.help) {
    printHelp();
    process.exit(0);
  }

  if ((cmd === "ci-gate" || cmd === "sdc-lint" || cmd === "lint-sdc") && (flags.sarif === true || flags.sarif === "")) {
    console.error("Error: --sarif requires an output path.");
    process.exit(2);
  }

  if (cmd === "vcd-events") {
    if (!pos[1]) {
      console.error("Usage: timinglens vcd-events <file.vcd> [--signal <name>] [--no-xz] [--start <t>] [--end <t>] [--limit <n>] [--json]");
      process.exit(2);
    }
    const { text } = readInput(pos[1]);
    const vcd = parseVcd(text);
    const filter = typeof flags.signal === "string" && flags.signal.trim() ? flags.signal.trim().toLowerCase() : null;
    const detectXz = !flags["no-xz"];
    const startT = flags.start !== undefined ? Number(flags.start) : -Infinity;
    const endT = flags.end !== undefined ? Number(flags.end) : Infinity;
    const limit = Math.max(1, Math.min(500, flags.limit !== undefined ? Number(flags.limit) : 100));
    const matched = vcd.signals.filter((s) => !filter || s.fullPath.toLowerCase().includes(filter) || s.name.toLowerCase().includes(filter));
    const xzEvents = [];
    const transitions = [];
    for (const sig of matched) {
      for (let i = 0; i < sig.transitions.length; i++) {
        const tr = sig.transitions[i];
        if (tr.time < startT || tr.time > endT) continue;
        const prev = i > 0 ? sig.transitions[i - 1].value : null;
        if (detectXz && /[xz]/i.test(String(tr.value))) {
          xzEvents.push({ time: tr.time, signal: sig.fullPath, width: sig.width, from: prev, to: tr.value });
        }
        transitions.push({ time: tr.time, signal: sig.fullPath, width: sig.width, from: prev, to: tr.value });
      }
    }
    xzEvents.sort((a, b) => a.time - b.time);
    transitions.sort((a, b) => a.time - b.time);
    console.log(JSON.stringify({
      timescale: vcd.timescale,
      window: { startTime: vcd.startTime, endTime: vcd.endTime },
      matchedSignals: matched.map((s) => s.fullPath),
      xzEventCount: xzEvents.length,
      xzEvents: xzEvents.slice(0, limit),
      totalTransitionsInWindow: transitions.length,
      transitions: transitions.slice(0, limit),
    }, null, 2));
    return;
  }

  if (cmd === "analyze") {
    if (!pos[1]) {
      console.error("Usage: timinglens analyze <file.rpt> [--json] [--md] [--svg out.svg]");
      process.exit(2);
    }
    const { text, fileName } = readInput(pos[1]);
    const report = parseTimingReport(text, { fileName });

    if (typeof flags.svg === "string") {
      const svg = exportCriticalPathSvg(report);
      fs.writeFileSync(path.resolve(flags.svg), svg, "utf8");
    }

    if (flags.json) {
      console.log(JSON.stringify(exportJsonSummary(report), null, 2));
    } else if (flags.md) {
      console.log(exportMarkdownReport(report));
    } else {
      const s = report.summary;
      console.log(`TimingLens v${version} — ${report.designName} [${s.status}]`);
      console.log(`  Vendor : ${report.vendorLabel} (${report.toolVersion})`);
      console.log(`  Device : ${report.device}`);
      console.log(`  WNS    : ${s.wns !== null ? `${s.wns.toFixed(3)} ns` : "N/A"}  |  TNS : ${s.tns !== null ? `${s.tns.toFixed(3)} ns` : "N/A"}`);
      console.log(`  WHS    : ${s.whs !== null ? `${s.whs.toFixed(3)} ns` : "N/A"}  |  Fmax: ${s.fmaxMhz !== null ? `${s.fmaxMhz.toFixed(2)} MHz` : "N/A"}`);
      console.log(`  Corners: ${report.corners.length}  |  Paths parsed: ${report.paths.length}  |  Failing endpoints: ${s.failingEndpoints}`);
      const diags = diagnoseBottlenecks(report);
      if (diags.length) {
        console.log("\nDiagnostics:");
        for (const d of diags) {
          console.log(`  [${d.severity.toUpperCase()}] ${d.title}`);
          console.log(`         -> ${d.recommendation}`);
        }
      }
    }
    process.exit(0);
  }

  if (cmd === "diff") {
    if (!pos[1] || !pos[2]) {
      console.error("Usage: timinglens diff <base.rpt> <head.rpt> [--json] [--md]");
      process.exit(2);
    }
    const b = readInput(pos[1]);
    const h = readInput(pos[2]);
    const baseReport = parseTimingReport(b.text, { fileName: b.fileName });
    const headReport = parseTimingReport(h.text, { fileName: h.fileName });
    const diff = diffReports(baseReport, headReport);

    if (flags.json) {
      console.log(JSON.stringify(diff, null, 2));
    } else if (flags.md) {
      console.log(exportMarkdownReport(headReport, diff));
    } else {
      console.log(`TimingLens Diff: ${diff.baseDesign} -> ${diff.headDesign} [${diff.verdict}]`);
      console.log(`  WNS       : ${diff.base.wns} ns -> ${diff.head.wns} ns (delta ${diff.deltaWns >= 0 ? "+" : ""}${diff.deltaWns} ns)`);
      console.log(`  TNS       : ${diff.base.tns} ns -> ${diff.head.tns} ns (delta ${diff.deltaTns >= 0 ? "+" : ""}${diff.deltaTns} ns)`);
      console.log(`  Fmax      : ${diff.base.fmaxMhz} MHz -> ${diff.head.fmaxMhz} MHz (delta ${diff.deltaFmaxMhz >= 0 ? "+" : ""}${diff.deltaFmaxMhz} MHz)`);
      console.log(`  DataDelay : ${diff.base.worstDataDelay} ns -> ${diff.head.worstDataDelay} ns (delta ${diff.deltaDataDelay >= 0 ? "+" : ""}${diff.deltaDataDelay} ns)`);
    }
    process.exit(0);
  }

  if (cmd === "vcd") {
    if (!pos[1]) {
      console.error("Usage: timinglens vcd <file.vcd> [--svg out.svg] [--radix hex|bin|dec] [--at <time>] [--json]");
      process.exit(2);
    }
    const { text } = readInput(pos[1]);
    const vcd = parseVcd(text);
    const radix = typeof flags.radix === "string" ? flags.radix : "hex";
    const cursorTime = flags.at !== undefined ? Number(flags.at) : null;

    if (typeof flags.svg === "string") {
      const svg = renderVcdSvg(vcd, { radix, cursorTime });
      fs.writeFileSync(path.resolve(flags.svg), svg, "utf8");
    }

    const snapshot = cursorTime !== null && Number.isFinite(cursorTime) ? getVcdSnapshotAt(vcd, cursorTime, radix) : null;

    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            date: vcd.date,
            version: vcd.version,
            timescale: vcd.timescale,
            startTime: vcd.startTime,
            endTime: vcd.endTime,
            signalCount: vcd.signals.length,
            signals: vcd.signals.map((s) => ({
              name: s.name,
              fullPath: s.fullPath,
              width: s.width,
              type: s.type,
              transitions: s.transitions.length,
            })),
            snapshot,
          },
          null,
          2
        )
      );
    } else {
      console.log(`TimingLens VCD — ${vcd.signals.length} signals, range ${vcd.startTime}..${vcd.endTime} (${vcd.timescale})`);
      if (vcd.version) console.log(`  Generator: ${vcd.version}`);
      for (const s of vcd.signals) {
        console.log(`  - ${s.fullPath} [${s.width}b ${s.type}] (${s.transitions.length} transitions)`);
      }
      if (snapshot) {
        console.log(`\nCursor @ ${cursorTime} (${vcd.timescale}):`);
        for (const row of snapshot) {
          console.log(`  ${row.fullPath.padEnd(28)} = ${row.formatted}`);
        }
      }
      if (typeof flags.svg === "string") {
        console.log(`\nSVG exported to: ${path.resolve(flags.svg)}`);
      }
    }
    process.exit(0);
  }

  if (cmd === "sdc-lint" || cmd === "lint-sdc") {
    if (!pos[1]) {
      console.error("Usage: timinglens sdc-lint <file.sdc> [--json] [--sarif <out.sarif>]");
      process.exit(2);
    }
    const { text, sourcePath } = readInput(pos[1]);
    const res = lintSdc(text, { sourcePath });
    writeSarif(flags.sarif, null, res);
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`TimingLens SDC/XDC Lint [${res.summary.status}] — ${res.statementCount} statements, ${res.clocks.length} clock(s)`);
      for (const c of res.clocks) {
        console.log(`  Clock '${c.name}': period=${c.periodNs} ns (${c.freqMhz} MHz)`);
      }
      if (res.diagnostics.length === 0) {
        console.log("  No lint warnings or errors.");
      } else {
        for (const d of res.diagnostics) {
          console.log(`  [${d.severity.toUpperCase()} ${d.code} L${d.line}] ${d.message}`);
          console.log(`    Fix: ${d.recommendation}`);
        }
      }
    }
    process.exit(res.summary.errors > 0 ? 1 : 0);
  }

  if (cmd === "ci-gate") {
    if (!pos[1]) {
      console.error("Usage: timinglens ci-gate <file.rpt> --min-wns <num> [--min-whs <num>] [--base <base.rpt>] [--summary <file.md>] [--sarif <out.sarif>]");
      process.exit(2);
    }
    const minWns = flags["min-wns"] !== undefined ? Number(flags["min-wns"]) : 0;
    const minWhs = flags["min-whs"] !== undefined ? Number(flags["min-whs"]) : 0;
    const { text, fileName, sourcePath } = readInput(pos[1]);
    const report = parseTimingReport(text, { fileName, sourcePath });
    writeSarif(flags.sarif, report);

    let diff = null;
    if (typeof flags.base === "string") {
      const b = readInput(flags.base);
      const baseReport = parseTimingReport(b.text, { fileName: b.fileName });
      diff = diffReports(baseReport, report);
    }

    const md = exportMarkdownReport(report, diff);
    if (typeof flags.summary === "string") {
      fs.writeFileSync(path.resolve(flags.summary), md, "utf8");
    } else if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${md}\n`, "utf8");
    }

    const wns = report.summary.wns;
    const whs = report.summary.whs;
    const failures = [];
    if (wns === null || wns < minWns) {
      failures.push(`Setup WNS ${wns ?? "N/A"} ns < threshold ${minWns} ns`);
    } else if (minWns === 0 && wns === 0 && report.clocks.some((clock) => clock.verdict === "FAIL")) {
      failures.push("nextpnr reported a setup violation at the target clock frequency.");
    }
    if (whs !== null && whs < minWhs) {
      failures.push(`Hold WHS ${whs} ns < threshold ${minWhs} ns`);
    }

    if (flags.json) {
      console.log(JSON.stringify({ passed: failures.length === 0, failures, summary: report.summary, diff }, null, 2));
    } else {
      console.log(md);
      if (failures.length) {
        console.error(`CI-GATE FAILED: ${failures.join("; ")}`);
      } else {
        console.log(`CI-GATE PASSED: WNS ${wns} ns >= ${minWns} ns, Fmax ${report.summary.fmaxMhz ?? "N/A"} MHz`);
      }
    }
    process.exit(failures.length ? 1 : 0);
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(2);
}

main();
