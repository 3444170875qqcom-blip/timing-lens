#!/usr/bin/env node
/**
 * TimingLens — Zero-Dependency Stdio JSON-RPC 2.0 MCP Server
 * Exposes local tools for Claude Code, Cursor, Windsurf, Antigravity, and Codex:
 *   1. analyze_timing_report
 *   2. diff_timing_reports
 *   3. inspect_vcd
 *   4. lint_sdc
 *   5. timinglens_export_sarif
 *
 * Supports both newline-delimited JSON-RPC (MCP 2024-11-05+) and Content-Length framing.
 */

import fs from "node:fs";
import path from "node:path";
import { parseTimingReport } from "../src/lib/sta_parser.js";
import { parseVcd, getVcdSnapshotAt, renderVcdSvg } from "../src/lib/vcd_parser.js";
import { lintSdc } from "../src/lib/sdc_lint.js";
import { diffReports, exportJsonSummary, exportMarkdownReport, exportSarif } from "../src/lib/analyzer.js";

const SERVER_INFO = {
  name: "timinglens-mcp",
  version: JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
};

const TOOLS = [
  {
    name: "analyze_timing_report",
    description:
      "Parse a Quartus TimeQuest (.sta.rpt), Vivado, OpenSTA / PrimeTime, or nextpnr report locally and return slack, Fmax, clocks, critical paths, and timing diagnostics.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or relative path to the timing report file." },
        content: { type: "string", description: "Raw timing report text (used if path is omitted)." },
        include_markdown: { type: "boolean", description: "Include formatted Markdown report." },
      },
    },
  },
  {
    name: "diff_timing_reports",
    description:
      "Compare two timing reports (baseline vs head) locally and compute delta WNS, delta TNS, delta Fmax, delta Data Delay, verdict (IMPROVED/REGRESSED/UNCHANGED), and top improved/regressed endpoints.",
    inputSchema: {
      type: "object",
      properties: {
        base_path: { type: "string", description: "Path to baseline timing report." },
        head_path: { type: "string", description: "Path to new/head timing report." },
        base_content: { type: "string", description: "Raw text of baseline report." },
        head_content: { type: "string", description: "Raw text of head report." },
      },
    },
  },
  {
    name: "inspect_vcd",
    description:
      "Parse an IEEE 1364 .vcd simulation waveform file locally, list hierarchical signals, query signal values at an optional cursor timestamp, and optionally render an SVG waveform.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to .vcd file." },
        content: { type: "string", description: "Raw VCD file content." },
        time: { type: "number", description: "Optional cursor timestamp for signal snapshot." },
        radix: { type: "string", enum: ["hex", "bin", "dec"], description: "Bus formatting radix (default hex)." },
        include_svg: { type: "boolean", description: "Include SVG waveform markup." },
      },
    },
  },
  {
    name: "lint_sdc",
    description:
      "Parse and lint SDC/XDC timing constraint files locally for missing clocks, missing I/O delays, missing clock uncertainty, unconstrained multi-clock CDC domains, and risky false paths.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to .sdc or .xdc file." },
        content: { type: "string", description: "Raw SDC/XDC constraint text." },
      },
    },
  },
  {
    name: "timinglens_export_sarif",
    description: "Return SARIF 2.1.0 for a local timing report, SDC/XDC constraints, or both.",
    inputSchema: {
      type: "object",
      properties: {
        report_path: { type: "string", description: "Path to a timing report." },
        report_content: { type: "string", description: "Inline timing report text." },
        sdc_path: { type: "string", description: "Path to an SDC/XDC file." },
        sdc_content: { type: "string", description: "Inline SDC/XDC constraints." },
      },
      anyOf: ["report_path", "report_content", "sdc_path", "sdc_content"].map((key) => ({ required: [key] })),
    },
  },
  {
    name: "query_vcd_events",
    description:
      "Deterministically scan an IEEE 1364 .vcd waveform locally for exact x/z unknown/high-Z glitches and signal transition timestamps within an optional time window (avoids LLM waveform hallucination).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path to local .vcd file." },
        content: { type: "string", description: "Raw VCD text (used if path is omitted)." },
        signal: { type: "string", description: "Optional signal name or fullPath substring filter (case-insensitive)." },
        detect_xz: { type: "boolean", description: "Include all x/z unknown or high-impedance state transitions (default true)." },
        start_time: { type: "number", description: "Optional inclusive start timestamp." },
        end_time: { type: "number", description: "Optional inclusive end timestamp." },
        limit: { type: "number", description: "Maximum transitions returned (default 100, max 500)." },
      },
    },
  },
];

function loadText(filePath, content, label) {
  if (typeof content === "string") {
    return { text: content, fileName: label };
  }
  if (typeof filePath === "string" && filePath.length > 0) {
    const abs = path.resolve(filePath);
    return { text: fs.readFileSync(abs, "utf8"), fileName: path.basename(abs), sourcePath: path.relative(process.cwd(), abs) };
  }
  throw new Error(`Missing required '${label || "path"}' or 'content' parameter.`);
}

function handleToolCall(name, args = {}) {
  if (name === "analyze_timing_report") {
    const { text, fileName } = loadText(args.path, args.content, "report");
    const report = parseTimingReport(text, { fileName });
    const payload = exportJsonSummary(report);
    if (args.include_markdown) payload.markdown = exportMarkdownReport(report);
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    };
  }

  if (name === "diff_timing_reports") {
    const b = loadText(args.base_path, args.base_content, "base");
    const h = loadText(args.head_path, args.head_content, "head");
    const baseReport = parseTimingReport(b.text, { fileName: b.fileName });
    const headReport = parseTimingReport(h.text, { fileName: h.fileName });
    const diff = diffReports(baseReport, headReport);
    return {
      content: [{ type: "text", text: JSON.stringify(diff, null, 2) }],
    };
  }

  if (name === "inspect_vcd") {
    const { text } = loadText(args.path, args.content, "vcd");
    const vcd = parseVcd(text);
    const radix = args.radix || "hex";
    const result = {
      date: vcd.date,
      version: vcd.version,
      timescale: vcd.timescale,
      startTime: vcd.startTime,
      endTime: vcd.endTime,
      signals: vcd.signals.map((s) => ({
        name: s.name,
        fullPath: s.fullPath,
        width: s.width,
        type: s.type,
        transitionCount: s.transitions.length,
      })),
    };
    if (typeof args.time === "number" && Number.isFinite(args.time)) {
      result.snapshot = getVcdSnapshotAt(vcd, args.time, radix);
    }
    if (args.include_svg) {
      result.svg = renderVcdSvg(vcd, { radix, cursorTime: args.time ?? null });
    }
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  }

  if (name === "lint_sdc") {
    const { text } = loadText(args.path, args.content, "sdc");
    const lint = lintSdc(text);
    return {
      content: [{ type: "text", text: JSON.stringify(lint, null, 2) }],
    };
  }

  if (name === "timinglens_export_sarif") {
    let report = null;
    let lint = null;
    if (args.report_path !== undefined || args.report_content !== undefined) {
      const { text, fileName, sourcePath } = loadText(args.report_path, args.report_content, "timing-report.rpt");
      report = parseTimingReport(text, { fileName, sourcePath });
    }
    if (args.sdc_path !== undefined || args.sdc_content !== undefined) {
      const { text, fileName, sourcePath } = loadText(args.sdc_path, args.sdc_content, "constraints.sdc");
      lint = lintSdc(text, { fileName, sourcePath });
    }
    if (!report && !lint) throw new Error("Supply a timing report or SDC/XDC constraints.");
    return { content: [{ type: "text", text: JSON.stringify(exportSarif(report, lint), null, 2) }] };
  }

  if (name === "query_vcd_events") {
    const { text } = loadText(args.path, args.content, "vcd");
    const vcd = parseVcd(text);
    const filter = typeof args.signal === "string" && args.signal.trim() ? args.signal.trim().toLowerCase() : null;
    const detectXz = args.detect_xz !== false;
    const startT = typeof args.start_time === "number" && Number.isFinite(args.start_time) ? args.start_time : -Infinity;
    const endT = typeof args.end_time === "number" && Number.isFinite(args.end_time) ? args.end_time : Infinity;
    const limit = Math.max(1, Math.min(500, Number.isFinite(args.limit) ? Math.floor(args.limit) : 100));

    const matchedSignals = vcd.signals.filter((s) =>
      !filter || s.fullPath.toLowerCase().includes(filter) || s.name.toLowerCase().includes(filter)
    );
    const xzEvents = [];
    const transitions = [];
    for (const sig of matchedSignals) {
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
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              timescale: vcd.timescale,
              window: { startTime: vcd.startTime, endTime: vcd.endTime },
              matchedSignals: matchedSignals.map((s) => s.fullPath),
              xzEventCount: xzEvents.length,
              xzEvents: xzEvents.slice(0, limit),
              totalTransitionsInWindow: transitions.length,
              transitions: transitions.slice(0, limit),
            },
            null,
            2
          ),
        },
      ],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

let useContentLength = false;

function sendMessage(msg) {
  const json = JSON.stringify(msg);
  if (useContentLength) {
    const bytes = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function handleRequest(req) {
  if (!req || typeof req !== "object") return;
  const { id, method, params } = req;

  // Notifications have no id
  if (method === "notifications/initialized" || method === "initialized") {
    return;
  }

  try {
    if (method === "initialize") {
      sendMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === "ping") {
      sendMessage({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      sendMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const result = handleToolCall(params?.name, params?.arguments || {});
      sendMessage({ jsonrpc: "2.0", id, result });
      return;
    }

    if (id !== undefined) {
      sendMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  } catch (err) {
    if (id !== undefined) {
      sendMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: err?.message || String(err) },
      });
    }
  }
}

// Stdio stream parser supporting both Content-Length framing and newline-delimited JSON
let buffer = Buffer.alloc(0);

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);

  while (buffer.length > 0) {
    const strHead = buffer.slice(0, Math.min(buffer.length, 64)).toString("utf8");
    if (/^Content-Length:/i.test(strHead)) {
      useContentLength = true;
      const sepIdx = buffer.indexOf("\r\n\r\n");
      if (sepIdx === -1) break;
      const header = buffer.slice(0, sepIdx).toString("utf8");
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        buffer = buffer.slice(sepIdx + 4);
        continue;
      }
      const len = Number(m[1]);
      if (buffer.length < sepIdx + 4 + len) break;
      const body = buffer.slice(sepIdx + 4, sepIdx + 4 + len).toString("utf8");
      buffer = buffer.slice(sepIdx + 4 + len);
      try {
        handleRequest(JSON.parse(body));
      } catch {
        // Ignore malformed frame
      }
    } else {
      const nlIdx = buffer.indexOf("\n");
      if (nlIdx === -1) break;
      const line = buffer.slice(0, nlIdx).toString("utf8").trim();
      buffer = buffer.slice(nlIdx + 1);
      if (!line) continue;
      try {
        handleRequest(JSON.parse(line));
      } catch {
        // Ignore non-JSON line
      }
    }
  }
});
