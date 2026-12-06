"use strict";

/**
 * TimingLens v0.5.0 — VS Code Extension Entrypoint
 * Zero external runtime dependencies; loads pure-ESM parsers from ./lib/.
 */

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const vscode = require("vscode");

let corePromise = null;

async function loadCore() {
  if (!corePromise) {
    const libDir = path.join(__dirname, "lib");
    corePromise = Promise.all([
      import(pathToFileURL(path.join(libDir, "sta_parser.js")).href),
      import(pathToFileURL(path.join(libDir, "vcd_parser.js")).href),
      import(pathToFileURL(path.join(libDir, "sdc_lint.js")).href),
      import(pathToFileURL(path.join(libDir, "analyzer.js")).href),
    ]).then(([sta, vcd, sdc, analyzer]) => ({
      ...sta,
      ...vcd,
      ...sdc,
      ...analyzer,
    }));
  }
  return corePromise;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function baseWebviewCss() {
  return `
    :root {
      --bg: #111315; --bg2: #191d21; --line: #2a3138;
      --ink: #e6eaee; --dim: #8c96a1; --gold: #d49a3a;
      --green: #4fb37c; --red: #e06c75; --blue: #5da9e9;
      --mono: "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 18px 22px 40px; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 13.5px; line-height: 1.5; }
    .hdr { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--line); padding-bottom: 12px; margin-bottom: 16px; flex-wrap: wrap; }
    .title { font-family: var(--mono); font-size: 16px; font-weight: 700; }
    .sub { font-family: var(--mono); font-size: 11.5px; color: var(--dim); }
    .badge { font-family: var(--mono); font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 3px; }
    .badge-ok { background: rgba(79,179,124,0.18); color: var(--green); border: 1px solid var(--green); }
    .badge-fail { background: rgba(224,108,117,0.18); color: var(--red); border: 1px solid var(--red); }
    .badge-warn { background: rgba(212,154,58,0.18); color: var(--gold); border: 1px solid var(--gold); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 18px; }
    .card { background: var(--bg2); border: 1px solid var(--line); border-radius: 4px; padding: 11px 13px; }
    .card-lbl { font-family: var(--mono); font-size: 11px; color: var(--dim); text-transform: uppercase; }
    .card-val { font-family: var(--mono); font-size: 18px; font-weight: 700; margin-top: 3px; }
    .neg { color: var(--red); } .pos { color: var(--green); } .gold { color: var(--gold); }
    h3 { font-family: var(--mono); font-size: 13px; color: var(--gold); text-transform: uppercase; letter-spacing: 0.6px; margin: 20px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 12px; background: var(--bg2); border: 1px solid var(--line); }
    th, td { padding: 7px 10px; border-bottom: 1px solid #222830; text-align: left; }
    th { color: var(--dim); font-weight: 600; background: #14181c; }
    .num { text-align: right; }
    .svg-box { overflow-x: auto; border: 1px solid var(--line); border-radius: 4px; background: var(--bg); padding: 8px; }
    .diag { background: var(--bg2); border-left: 3px solid var(--gold); padding: 10px 12px; margin-bottom: 8px; border-radius: 2px; }
    .diag.critical, .diag.error { border-left-color: var(--red); }
    .diag.ok { border-left-color: var(--green); }
    .diag-title { font-family: var(--mono); font-weight: 700; font-size: 12.5px; }
    .diag-rec { color: var(--dim); font-size: 12.5px; margin-top: 3px; }
    .ctrl-bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; background: var(--bg2); border: 1px solid var(--line); padding: 10px 12px; border-radius: 4px; margin-bottom: 12px; font-family: var(--mono); font-size: 12px; }
    .ctrl-bar input, .ctrl-bar select, button { background: #111315; color: var(--ink); border: 1px solid var(--line); padding: 4px 8px; border-radius: 3px; font-family: var(--mono); font-size: 12px; }
    button { background: var(--gold); color: #111315; font-weight: 700; border: none; cursor: pointer; padding: 6px 12px; }
  `;
}

async function resolveTargetFile(uri, filters, label) {
  if (uri && uri.fsPath) return uri.fsPath;
  const active = vscode.window.activeTextEditor?.document?.uri?.fsPath;
  if (active) {
    const ext = path.extname(active).toLowerCase().slice(1);
    const allowed = Object.values(filters).flat();
    if (allowed.includes(ext)) return active;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: label,
    filters,
  });
  return picked && picked[0] ? picked[0].fsPath : null;
}

function renderReportHtml(report, svg, diagnostics, markdown) {
  const s = report.summary;
  const badgeClass = s.status === "MET" ? "badge-ok" : "badge-fail";
  const cornersRows = (report.corners || [])
    .map(
      (c) => `<tr>
      <td>${escapeHtml(c.name)}</td>
      <td class="num">${c.fmaxMhz !== null ? c.fmaxMhz.toFixed(2) + " MHz" : "—"}</td>
      <td class="num ${c.wns < 0 ? "neg" : "pos"}">${c.wns !== null ? c.wns.toFixed(3) : "—"}</td>
      <td class="num ${c.tns < 0 ? "neg" : ""}">${c.tns !== null ? c.tns.toFixed(3) : "—"}</td>
      <td class="num ${c.whs < 0 ? "neg" : "pos"}">${c.whs !== null ? c.whs.toFixed(3) : "—"}</td>
    </tr>`
    )
    .join("");

  const topPaths = (report.paths || []).filter((p) => p.type === "setup").slice(0, 15);
  const pathRows = topPaths
    .map(
      (p) => `<tr>
      <td class="num ${p.slack < 0 ? "neg" : "pos"}">${p.slack.toFixed(3)}</td>
      <td>${escapeHtml(p.from)}</td>
      <td>${escapeHtml(p.to)}</td>
      <td class="num">${p.dataDelay !== null ? p.dataDelay.toFixed(3) : "—"}</td>
      <td class="num">${p.clockSkew !== null ? p.clockSkew.toFixed(3) : "—"}</td>
      <td>${escapeHtml(p.corner || "")}</td>
    </tr>`
    )
    .join("");

  const diagHtml = diagnostics
    .map(
      (d) => `<div class="diag ${escapeHtml(d.severity)}">
      <div class="diag-title">[${escapeHtml(d.category)}] ${escapeHtml(d.title)}</div>
      <div class="diag-rec">${escapeHtml(d.recommendation)}</div>
    </div>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${baseWebviewCss()}</style></head>
<body>
  <div class="hdr">
    <div>
      <div class="title">TimingLens · ${escapeHtml(report.designName)}</div>
      <div class="sub">${escapeHtml(report.vendorLabel)} · ${escapeHtml(report.device)} · ${escapeHtml(report.toolVersion)}</div>
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <span class="badge ${badgeClass}">${escapeHtml(s.status)}</span>
      <button id="copyMd">Copy Markdown</button>
    </div>
  </div>
  <div class="grid">
    <div class="card"><div class="card-lbl">Setup WNS</div><div class="card-val ${s.wns < 0 ? "neg" : "pos"}">${s.wns !== null ? s.wns.toFixed(3) + " ns" : "N/A"}</div></div>
    <div class="card"><div class="card-lbl">Setup TNS</div><div class="card-val ${s.tns < 0 ? "neg" : "pos"}">${s.tns !== null ? s.tns.toFixed(3) + " ns" : "N/A"}</div></div>
    <div class="card"><div class="card-lbl">Worst Fmax</div><div class="card-val gold">${s.fmaxMhz !== null ? s.fmaxMhz.toFixed(2) + " MHz" : "N/A"}</div></div>
    <div class="card"><div class="card-lbl">Hold WHS</div><div class="card-val ${s.whs < 0 ? "neg" : "pos"}">${s.whs !== null ? s.whs.toFixed(3) + " ns" : "N/A"}</div></div>
    <div class="card"><div class="card-lbl">Failing Endpoints</div><div class="card-val ${s.failingEndpoints > 0 ? "neg" : "pos"}">${s.failingEndpoints}</div></div>
  </div>
  <h3>Critical Path Waterfall</h3>
  <div class="svg-box">${svg}</div>
  <h3>Bottleneck Diagnostics &amp; Closure Hints</h3>
  ${diagHtml}
  <h3>Multi-Corner Summary</h3>
  <table><thead><tr><th>Corner</th><th class="num">Fmax</th><th class="num">WNS (ns)</th><th class="num">TNS (ns)</th><th class="num">WHS (ns)</th></tr></thead><tbody>${cornersRows}</tbody></table>
  <h3>Top Setup Paths</h3>
  <table><thead><tr><th class="num">Slack (ns)</th><th>From</th><th>To</th><th class="num">Data Delay</th><th class="num">Skew</th><th>Corner</th></tr></thead><tbody>${pathRows}</tbody></table>
  <script>
    const vscode = acquireVsCodeApi();
    const md = ${JSON.stringify(markdown).replace(/<\//g, "<\\/")};
    document.getElementById("copyMd").addEventListener("click", () => vscode.postMessage({ type: "copyMarkdown", text: md }));
  </script>
</body>
</html>`;
}

function renderDiffHtml(diff) {
  const badge = diff.verdict === "IMPROVED" ? "badge-ok" : diff.verdict === "REGRESSED" ? "badge-fail" : "badge-warn";
  const fmt = (v, unit = "") => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v}${unit}`);
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${baseWebviewCss()}</style></head>
<body>
  <div class="hdr">
    <div>
      <div class="title">TimingLens Diff · ${escapeHtml(diff.baseDesign)} → ${escapeHtml(diff.headDesign)}</div>
      <div class="sub">Local before/after Static Timing closure comparator</div>
    </div>
    <span class="badge ${badge}">${escapeHtml(diff.verdict)}</span>
  </div>
  <div class="grid">
    <div class="card"><div class="card-lbl">Delta WNS</div><div class="card-val ${diff.deltaWns >= 0 ? "pos" : "neg"}">${fmt(diff.deltaWns, " ns")}</div></div>
    <div class="card"><div class="card-lbl">Delta TNS</div><div class="card-val ${diff.deltaTns >= 0 ? "pos" : "neg"}">${fmt(diff.deltaTns, " ns")}</div></div>
    <div class="card"><div class="card-lbl">Delta Fmax</div><div class="card-val ${diff.deltaFmaxMhz >= 0 ? "pos" : "neg"}">${fmt(diff.deltaFmaxMhz, " MHz")}</div></div>
    <div class="card"><div class="card-lbl">Delta Data Delay</div><div class="card-val ${diff.deltaDataDelay <= 0 ? "pos" : "neg"}">${fmt(diff.deltaDataDelay, " ns")}</div></div>
  </div>
  <h3>Side-by-Side Comparison</h3>
  <table>
    <thead><tr><th>Metric</th><th class="num">Base (${escapeHtml(diff.baseDesign)})</th><th class="num">Head (${escapeHtml(diff.headDesign)})</th><th class="num">Delta</th></tr></thead>
    <tbody>
      <tr><td>Status</td><td class="num">${escapeHtml(diff.base.status)}</td><td class="num">${escapeHtml(diff.head.status)}</td><td class="num">${escapeHtml(diff.verdict)}</td></tr>
      <tr><td>Setup WNS (ns)</td><td class="num">${diff.base.wns ?? "—"}</td><td class="num">${diff.head.wns ?? "—"}</td><td class="num">${fmt(diff.deltaWns)}</td></tr>
      <tr><td>Setup TNS (ns)</td><td class="num">${diff.base.tns ?? "—"}</td><td class="num">${diff.head.tns ?? "—"}</td><td class="num">${fmt(diff.deltaTns)}</td></tr>
      <tr><td>Fmax (MHz)</td><td class="num">${diff.base.fmaxMhz ?? "—"}</td><td class="num">${diff.head.fmaxMhz ?? "—"}</td><td class="num">${fmt(diff.deltaFmaxMhz)}</td></tr>
      <tr><td>Worst Data Delay (ns)</td><td class="num">${diff.base.worstDataDelay ?? "—"}</td><td class="num">${diff.head.worstDataDelay ?? "—"}</td><td class="num">${fmt(diff.deltaDataDelay)}</td></tr>
    </tbody>
  </table>
</body>
</html>`;
}

function renderVcdHtml(vcd, initialSvg, fileName) {
  const payload = JSON.stringify({
    timescale: vcd.timescale,
    startTime: vcd.startTime,
    endTime: vcd.endTime,
    signals: vcd.signals.slice(0, 24),
  }).replace(/<\//g, "<\\/");
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${baseWebviewCss()}</style></head>
<body>
  <div class="hdr">
    <div>
      <div class="title">TimingLens VCD · ${escapeHtml(fileName)}</div>
      <div class="sub">${escapeHtml(vcd.version || "IEEE 1364 VCD")} · Timescale ${escapeHtml(vcd.timescale)} · ${vcd.signals.length} signals</div>
    </div>
    <span class="badge badge-ok">${vcd.startTime}..${vcd.endTime} ${escapeHtml(vcd.timescale)}</span>
  </div>
  <div class="ctrl-bar">
    <label>Cursor: <input id="cursor" type="range" min="${vcd.startTime}" max="${Math.max(vcd.startTime + 1, vcd.endTime)}" value="${Math.round((vcd.startTime + vcd.endTime) / 2)}"/> <span id="cursorVal"></span></label>
    <label>Radix: <select id="radix"><option value="hex">Hex</option><option value="bin">Binary</option><option value="dec">Decimal</option></select></label>
  </div>
  <div class="svg-box" id="svgWrap">${initialSvg}</div>
  <h3>Signal Values at Cursor</h3>
  <table><thead><tr><th>Signal</th><th>Width</th><th class="num">Value</th></tr></thead><tbody id="snapBody"></tbody></table>
  <script>
    const vscode = acquireVsCodeApi();
    const vcd = ${payload};
    const cursorEl = document.getElementById("cursor");
    const cursorVal = document.getElementById("cursorVal");
    const radixEl = document.getElementById("radix");
    const snapBody = document.getElementById("snapBody");

    function valAt(sig, t) {
      let ans = "x";
      for (const ev of sig.transitions) {
        if (ev.time <= t) ans = ev.value; else break;
      }
      return ans;
    }
    function fmt(raw, w, r) {
      if (w <= 1) return raw;
      const p = String(raw).padStart(w, "0");
      if (r === "bin") return "0b" + p;
      if (/[xz]/i.test(p)) return "X";
      const big = BigInt("0b" + p);
      return r === "dec" ? big.toString(10) : "0x" + big.toString(16).toUpperCase().padStart(Math.ceil(w / 4), "0");
    }
    function refresh() {
      const t = Number(cursorEl.value);
      const r = radixEl.value;
      cursorVal.textContent = t + " " + vcd.timescale;
      snapBody.innerHTML = vcd.signals.map(s => "<tr><td>" + s.fullPath + "</td><td>" + s.width + "b</td><td class='num gold'>" + fmt(valAt(s, t), s.width, r) + "</td></tr>").join("");
      vscode.postMessage({ type: "rerenderVcd", cursorTime: t, radix: r });
    }
    window.addEventListener("message", ev => {
      if (ev.data && ev.data.type === "vcdSvg") document.getElementById("svgWrap").innerHTML = ev.data.svg;
    });
    cursorEl.addEventListener("input", refresh);
    radixEl.addEventListener("change", refresh);
    refresh();
  </script>
</body>
</html>`;
}

function renderSdcHtml(lint, fileName) {
  const badge = lint.summary.status === "PASS" ? "badge-ok" : lint.summary.status === "FAIL" ? "badge-fail" : "badge-warn";
  const clkRows = lint.clocks
    .map((c) => `<tr><td>${escapeHtml(c.name)}</td><td class="num">${c.periodNs} ns</td><td class="num gold">${c.freqMhz} MHz</td><td>L${c.line}</td></tr>`)
    .join("");
  const diagHtml = lint.diagnostics.length
    ? lint.diagnostics
        .map(
          (d) => `<div class="diag ${escapeHtml(d.severity)}">
        <div class="diag-title">[${escapeHtml(d.severity.toUpperCase())} · ${escapeHtml(d.code)} · L${d.line}] ${escapeHtml(d.message)}</div>
        <div class="diag-rec">${escapeHtml(d.recommendation)}</div>
      </div>`
        )
        .join("")
    : `<div class="diag ok"><div class="diag-title">No SDC/XDC issues detected.</div></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><style>${baseWebviewCss()}</style></head>
<body>
  <div class="hdr">
    <div>
      <div class="title">TimingLens SDC/XDC Lint · ${escapeHtml(fileName)}</div>
      <div class="sub">${lint.statementCount} statements · ${lint.clocks.length} clock(s) · ${lint.falsePaths.length} false path(s)</div>
    </div>
    <span class="badge ${badge}">${escapeHtml(lint.summary.status)}</span>
  </div>
  <h3>Defined Clocks &amp; Target Fmax</h3>
  <table><thead><tr><th>Clock</th><th class="num">Period</th><th class="num">Target Fmax</th><th>Line</th></tr></thead><tbody>${clkRows || "<tr><td colspan='4'>No clocks defined</td></tr>"}</tbody></table>
  <h3>Lint Diagnostics</h3>
  ${diagHtml}
</body>
</html>`;
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("timinglens.openReport", async (uri) => {
      const filePath = await resolveTargetFile(uri, { "Timing Reports": ["rpt", "txt", "log"] }, "Analyze Timing Report");
      if (!filePath) return;
      const core = await loadCore();
      const text = fs.readFileSync(filePath, "utf8");
      const report = core.parseTimingReport(text, { fileName: path.basename(filePath) });
      const svg = core.exportCriticalPathSvg(report);
      const diags = core.diagnoseBottlenecks(report);
      const md = core.exportMarkdownReport(report);

      const panel = vscode.window.createWebviewPanel("timinglensReport", `TimingLens: ${report.designName}`, vscode.ViewColumn.Beside, {
        enableScripts: true,
      });
      panel.webview.html = renderReportHtml(report, svg, diags, md);
      panel.webview.onDidReceiveMessage(async (msg) => {
        if (msg.type === "copyMarkdown") {
          await vscode.env.clipboard.writeText(msg.text);
          vscode.window.showInformationMessage("TimingLens Markdown report copied to clipboard.");
        }
      });
    }),

    vscode.commands.registerCommand("timinglens.diffReports", async () => {
      const basePick = await vscode.window.showOpenDialog({
        canSelectMany: false,
        openLabel: "Select Baseline Timing Report",
        filters: { "Timing Reports": ["rpt", "txt", "log"] },
      });
      if (!basePick?.[0]) return;
      const headPick = await vscode.window.showOpenDialog({
        canSelectMany: false,
        openLabel: "Select Head/New Timing Report",
        filters: { "Timing Reports": ["rpt", "txt", "log"] },
      });
      if (!headPick?.[0]) return;

      const core = await loadCore();
      const baseR = core.parseTimingReport(fs.readFileSync(basePick[0].fsPath, "utf8"), { fileName: path.basename(basePick[0].fsPath) });
      const headR = core.parseTimingReport(fs.readFileSync(headPick[0].fsPath, "utf8"), { fileName: path.basename(headPick[0].fsPath) });
      const diff = core.diffReports(baseR, headR);

      const panel = vscode.window.createWebviewPanel("timinglensDiff", `TimingLens Diff: ${diff.baseDesign} -> ${diff.headDesign}`, vscode.ViewColumn.Beside, {
        enableScripts: true,
      });
      panel.webview.html = renderDiffHtml(diff);
    }),

    vscode.commands.registerCommand("timinglens.openVcd", async (uri) => {
      const filePath = await resolveTargetFile(uri, { "VCD Waveforms": ["vcd"] }, "Open VCD Waveform");
      if (!filePath) return;
      const core = await loadCore();
      const vcd = core.parseVcd(fs.readFileSync(filePath, "utf8"));
      const initialSvg = core.renderVcdSvg(vcd, { radix: "hex" });

      const panel = vscode.window.createWebviewPanel("timinglensVcd", `TimingLens VCD: ${path.basename(filePath)}`, vscode.ViewColumn.Beside, {
        enableScripts: true,
      });
      panel.webview.html = renderVcdHtml(vcd, initialSvg, path.basename(filePath));
      panel.webview.onDidReceiveMessage((msg) => {
        if (msg.type === "rerenderVcd") {
          const svg = core.renderVcdSvg(vcd, { cursorTime: msg.cursorTime, radix: msg.radix });
          panel.webview.postMessage({ type: "vcdSvg", svg });
        }
      });
    }),

    vscode.commands.registerCommand("timinglens.lintSdc", async (uri) => {
      const filePath = await resolveTargetFile(uri, { "SDC/XDC Constraints": ["sdc", "xdc"] }, "Lint SDC/XDC File");
      if (!filePath) return;
      const core = await loadCore();
      const lint = core.lintSdc(fs.readFileSync(filePath, "utf8"));

      const panel = vscode.window.createWebviewPanel("timinglensSdc", `TimingLens SDC: ${path.basename(filePath)}`, vscode.ViewColumn.Beside, {
        enableScripts: true,
      });
      panel.webview.html = renderSdcHtml(lint, path.basename(filePath));
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
