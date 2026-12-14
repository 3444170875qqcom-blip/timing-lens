import { parseTimingReport } from "./lib/sta_parser.js";
import { parseVcd, getVcdSnapshotAt, renderVcdSvg } from "./lib/vcd_parser.js";
import { lintSdc } from "./lib/sdc_lint.js";
import { diffReports, diagnoseBottlenecks, exportCriticalPathSvg } from "./lib/analyzer.js";

const api = typeof browser !== "undefined" ? browser : chrome;

let currentReport = null;
let baseReport = null;
let headReport = null;
let currentVcd = null;

const BUILTIN_DEMO_BASE = `TimeQuest Timing Analyzer report for dot4_comb
Quartus II 64-Bit Version 13.1.0 Build 162 10/23/2013 SJ Full Version
+--------------------------------------------------------------------------+
; TimeQuest Timing Analyzer Summary                                        ;
+--------------------+-----------------------------------------------------+
; Quartus II Version ; Version 13.1.0 Build 162 10/23/2013 SJ Full Version ;
; Revision Name      ; dot4_comb                                           ;
; Device Family      ; Cyclone IV E                                        ;
; Device Name        ; EP4CE6F17C8                                         ;
+--------------------+-----------------------------------------------------+
+----------------------------------------------------------------------+
; Clocks                                                               ;
+------------+------+--------+-----------+-------+-------+-------------+
; Clock Name ; Type ; Period ; Frequency ; Rise  ; Fall  ; Targets     ;
+------------+------+--------+-----------+-------+-------+-------------+
; clk        ; Base ; 10.000 ; 100.0 MHz ; 0.000 ; 5.000 ; { clk }     ;
+------------+------+--------+-----------+-------+-------+-------------+
+-------------------------------------------------+
; Slow 1200mV 85C Model Fmax Summary              ;
+-----------+-----------------+------------+------+
; Fmax      ; Restricted Fmax ; Clock Name ; Note ;
+-----------+-----------------+------------+------+
; 79.09 MHz ; 79.09 MHz       ; clk        ;      ;
+-----------+-----------------+------------+------+
+-------------------------------------+
; Slow 1200mV 85C Model Setup Summary ;
+-------+--------+--------------------+
; Clock ; Slack  ; End Point TNS      ;
+-------+--------+--------------------+
; clk   ; -2.644 ; -35.478            ;
+-------+--------+--------------------+
+------------------------------------+
; Slow 1200mV 85C Model Hold Summary ;
+-------+-------+--------------------+
; Clock ; Slack ; End Point TNS      ;
+-------+-------+--------------------+
; clk   ; 5.585 ; 0.000              ;
+-------+-------+--------------------+
+-------------------------------------------------------------------------------------------------------+
; Slow 1200mV 85C Model Setup: 'clk'                                                                    ;
+--------+-----------+------------+--------------+-------------+--------------+------------+------------+
; Slack  ; From Node ; To Node    ; Launch Clock ; Latch Clock ; Relationship ; Clock Skew ; Data Delay ;
+--------+-----------+------------+--------------+-------------+--------------+------------+------------+
; -2.644 ; a0[3]     ; y[15]~reg0 ; clk          ; clk         ; 10.000       ; 2.490      ; 13.002     ;
; -2.590 ; a0[5]     ; y[15]~reg0 ; clk          ; clk         ; 10.000       ; 2.490      ; 12.948     ;
; -2.539 ; a2[5]     ; y[15]~reg0 ; clk          ; clk         ; 10.000       ; 2.490      ; 12.897     ;
; -2.474 ; a0[3]     ; y[14]~reg0 ; clk          ; clk         ; 10.000       ; 2.490      ; 12.832     ;
+--------+-----------+------------+--------------+-------------+--------------+------------+------------+`;

const BUILTIN_DEMO_HEAD = `TimeQuest Timing Analyzer report for dot4_pipe1
Quartus II 64-Bit Version 13.1.0 Build 162 10/23/2013 SJ Full Version
+--------------------------------------------------------------------------+
; TimeQuest Timing Analyzer Summary                                        ;
+--------------------+-----------------------------------------------------+
; Quartus II Version ; Version 13.1.0 Build 162 10/23/2013 SJ Full Version ;
; Revision Name      ; dot4_pipe1                                          ;
; Device Family      ; Cyclone IV E                                        ;
; Device Name        ; EP4CE6F17C8                                         ;
+--------------------+-----------------------------------------------------+
+----------------------------------------------------------------------+
; Clocks                                                               ;
+------------+------+--------+-----------+-------+-------+-------------+
; Clock Name ; Type ; Period ; Frequency ; Rise  ; Fall  ; Targets     ;
+------------+------+--------+-----------+-------+-------+-------------+
; clk        ; Base ; 10.000 ; 100.0 MHz ; 0.000 ; 5.000 ; { clk }     ;
+------------+------+--------+-----------+-------+-------+-------------+
+--------------------------------------------------+
; Slow 1200mV 85C Model Fmax Summary               ;
+------------+-----------------+------------+------+
; Fmax       ; Restricted Fmax ; Clock Name ; Note ;
+------------+-----------------+------------+------+
; 125.19 MHz ; 125.19 MHz      ; clk        ;      ;
+------------+-----------------+------------+------+
+-------------------------------------+
; Slow 1200mV 85C Model Setup Summary ;
+-------+-------+---------------------+
; Clock ; Slack ; End Point TNS       ;
+-------+-------+---------------------+
; clk   ; 2.012 ; 0.000               ;
+-------+-------+---------------------+
+------------------------------------+
; Slow 1200mV 85C Model Hold Summary ;
+-------+-------+--------------------+
; Clock ; Slack ; End Point TNS      ;
+-------+-------+--------------------+
; clk   ; 2.965 ; 0.000              ;
+-------+-------+--------------------+
+-------------------------------------------------------------------------------------------------------+
; Slow 1200mV 85C Model Setup: 'clk'                                                                    ;
+-------+------------+------------+--------------+-------------+--------------+------------+------------+
; Slack ; From Node  ; To Node    ; Launch Clock ; Latch Clock ; Relationship ; Clock Skew ; Data Delay ;
+-------+------------+------------+--------------+-------------+--------------+------------+------------+
; 2.012 ; y[8]~reg0  ; y[8]       ; clk          ; clk         ; 10.000       ; -2.533     ; 3.435      ;
; 2.080 ; y[9]~reg0  ; y[9]       ; clk          ; clk         ; 10.000       ; -2.569     ; 3.331      ;
; 2.342 ; p2_q[3]    ; y[15]~reg0 ; clk          ; clk         ; 10.000       ; 0.055      ; 7.581      ;
; 2.480 ; p2_q[3]    ; y[17]~reg0 ; clk          ; clk         ; 10.000       ; 0.055      ; 7.443      ;
+-------+------------+------------+--------------+-------------+--------------+------------+------------+`;

const BUILTIN_DEMO_VCD = `$timescale 1ns $end
$scope module tb_axi_stream $end
  $var wire 1 ! clk $end
  $var wire 1 " rst_n $end
  $var wire 1 # tvalid $end
  $var wire 1 $ tready $end
  $var wire 16 % tdata [15:0] $end
$upscope $end
$enddefinitions $end
$dumpvars
0!
0"
0#
0$
b0000000000000000 %
$end
#5
1!
#10
0!
1"
#15
1!
#20
0!
1#
1$
b0000000010100101 %
#25
1!
#30
0!
b0001001000110100 %
#35
1!
#40
0!
0$
b0010001101000101 %
#45
1!
#50
0!
#60
1$
#70
b1100101011111110 %
#80
0#
#100
0!`;

const BUILTIN_DEMO_SDC = `create_clock -name clk -period 10.000 [get_ports {clk}]
derive_clock_uncertainty
set_input_delay  -clock clk 2.000 [remove_from_collection [all_inputs] [get_ports {clk}]]
set_output_delay -clock clk 2.000 [all_outputs]
set_false_path -from [get_ports {a0 a1 a2 a3 b0 b1 b2 b3}]`;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function setStatus(msg) {
  document.getElementById("statusBar").textContent = msg;
}

function switchTab(tabName) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${tabName}`));
}

function clearStaView(message) {
  currentReport = null;
  document.getElementById("staSummary").innerHTML = "";
  document.getElementById("staWaterfall").innerHTML = "";
  document.getElementById("staDiags").innerHTML = "";
  document.getElementById("staCorners").innerHTML = "";
  document.getElementById("staPaths").innerHTML = "";
  if (message) setStatus(message);
}

function renderSta(report) {
  currentReport = report;
  const s = report.summary || {};
  const holdFailCount =
    s.holdFailingEndpoints !== undefined
      ? s.holdFailingEndpoints
      : (report.paths || []).some((p) => p.type === "hold")
        ? (report.paths || []).filter((p) => p.type === "hold" && p.slack !== null && p.slack < 0).length
        : (s.whs !== null && s.whs !== undefined && s.whs < 0 ? null : 0);
  const setupFailLabel = `${s.setupFailingEndpoints ?? s.failingEndpoints ?? 0} setup fail`;
  const holdFailLabel = holdFailCount === null ? "hold fail: N/A" : `${holdFailCount} hold fail`;
  const wnsText = s.wns !== null && s.wns !== undefined ? s.wns.toFixed(3) : "N/A";
  const tnsText = s.tns !== null && s.tns !== undefined ? s.tns.toFixed(3) : "N/A";
  const whsText = s.whs !== null && s.whs !== undefined ? `${s.whs.toFixed(3)} ns` : "N/A";
  const fmaxText = s.fmaxMhz !== null && s.fmaxMhz !== undefined ? `${s.fmaxMhz.toFixed(2)} MHz` : "N/A";

  document.getElementById("staSummary").innerHTML = `
    <div class="mcard"><div class="mcard-lbl">Design / Status</div><div class="mcard-val ${s.status === "MET" ? "pos" : s.status === "VIOLATED" ? "neg" : "gold"}">${esc(report.designName)} · ${esc(s.status)}</div></div>
    <div class="mcard"><div class="mcard-lbl">Worst Fmax</div><div class="mcard-val gold">${fmaxText}</div></div>
    <div class="mcard"><div class="mcard-lbl">Setup WNS / TNS</div><div class="mcard-val ${s.wns !== null && s.wns < 0 ? "neg" : s.wns !== null ? "pos" : ""}">${wnsText} / ${tnsText} ns · ${esc(setupFailLabel)}</div></div>
    <div class="mcard"><div class="mcard-lbl">Hold WHS / Failing</div><div class="mcard-val ${s.whs !== null && s.whs < 0 ? "neg" : s.whs !== null ? "pos" : ""}">${whsText} · ${esc(holdFailLabel)}</div></div>
  `;
  document.getElementById("staWaterfall").innerHTML = exportCriticalPathSvg(report, { width: 640, maxPaths: 6 });

  const diags = diagnoseBottlenecks(report);
  document.getElementById("staDiags").innerHTML =
    `<div class="sec-h">Diagnostics &amp; Closure Hints</div>` +
    diags
      .map((d) => `<div class="diag ${esc(d.severity)}"><div class="diag-t">[${esc(d.category)}] ${esc(d.title)}</div><div class="diag-r">${esc(d.recommendation)}</div></div>`)
      .join("");

  const corners = report.corners || [];
  document.getElementById("staCorners").innerHTML = corners.length
    ? `<div class="sec-h">Corners</div><table><thead><tr><th>Corner</th><th class="num">Fmax</th><th class="num">WNS</th><th class="num">WHS</th></tr></thead><tbody>` +
      corners
        .map(
          (c) =>
            `<tr><td>${esc(c.name)}</td><td class="num">${c.fmaxMhz !== null && c.fmaxMhz !== undefined ? c.fmaxMhz.toFixed(2) : "—"}</td><td class="num ${c.wns !== null && c.wns < 0 ? "neg" : c.wns !== null ? "pos" : ""}">${c.wns !== null && c.wns !== undefined ? c.wns.toFixed(3) : "—"}</td><td class="num ${c.whs !== null && c.whs < 0 ? "neg" : ""}">${c.whs !== null && c.whs !== undefined ? c.whs.toFixed(3) : "—"}</td></tr>`
        )
        .join("") +
      `</tbody></table>`
    : "";

  const setups = (report.paths || []).filter((p) => p.type === "setup").slice(0, 8);
  document.getElementById("staPaths").innerHTML = setups.length
    ? `<div class="sec-h">Top Setup Paths</div><table><thead><tr><th class="num">Slack</th><th>From → To</th><th class="num">Delay</th></tr></thead><tbody>` +
      setups
        .map((p) => {
          const hasSlack = p.slack !== null && p.slack !== undefined && Number.isFinite(p.slack);
          const slackCls = hasSlack ? (p.slack < 0 ? "neg" : "pos") : "";
          const slackStr = hasSlack ? p.slack.toFixed(3) : "N/A";
          const delayStr = p.dataDelay !== null && p.dataDelay !== undefined && Number.isFinite(p.dataDelay) ? p.dataDelay.toFixed(3) : "—";
          return `<tr><td class="num ${slackCls}">${slackStr}</td><td>${esc(p.from)} → ${esc(p.to)}</td><td class="num">${delayStr}</td></tr>`;
        })
        .join("") +
      `</tbody></table>`
    : "";

  setStatus(`Parsed ${report.vendorLabel}: ${report.designName} (${s.status}, WNS ${wnsText} ns, Fmax ${fmaxText})`);
}

function renderDiff() {
  document.getElementById("diffBaseName").textContent = baseReport ? `${baseReport.designName} (${baseReport.summary.wns} ns)` : "Not loaded";
  document.getElementById("diffHeadName").textContent = headReport ? `${headReport.designName} (${headReport.summary.wns} ns)` : "Not loaded";
  if (!baseReport || !headReport) return;

  const d = diffReports(baseReport, headReport);
  const fmt = (v, unit = "") => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${v}${unit}`);
  document.getElementById("diffOutput").innerHTML = `
    <div class="metrics-grid">
      <div class="mcard"><div class="mcard-lbl">Verdict</div><div class="mcard-val ${d.verdict === "IMPROVED" ? "pos" : d.verdict === "REGRESSED" ? "neg" : "gold"}">${esc(d.verdict)}</div></div>
      <div class="mcard"><div class="mcard-lbl">Delta Fmax</div><div class="mcard-val ${d.deltaFmaxMhz >= 0 ? "pos" : "neg"}">${fmt(d.deltaFmaxMhz, " MHz")}</div></div>
      <div class="mcard"><div class="mcard-lbl">Delta WNS</div><div class="mcard-val ${d.deltaWns >= 0 ? "pos" : "neg"}">${fmt(d.deltaWns, " ns")}</div></div>
      <div class="mcard"><div class="mcard-lbl">Delta Data Delay</div><div class="mcard-val ${d.deltaDataDelay <= 0 ? "pos" : "neg"}">${fmt(d.deltaDataDelay, " ns")}</div></div>
    </div>
    <table>
      <thead><tr><th>Metric</th><th class="num">Base</th><th class="num">Head</th><th class="num">Delta</th></tr></thead>
      <tbody>
        <tr><td>Setup WNS</td><td class="num">${d.base.wns ?? "—"}</td><td class="num">${d.head.wns ?? "—"}</td><td class="num">${fmt(d.deltaWns, " ns")}</td></tr>
        <tr><td>Setup TNS</td><td class="num">${d.base.tns ?? "—"}</td><td class="num">${d.head.tns ?? "—"}</td><td class="num">${fmt(d.deltaTns, " ns")}</td></tr>
        <tr><td>Fmax (MHz)</td><td class="num">${d.base.fmaxMhz ?? "—"}</td><td class="num">${d.head.fmaxMhz ?? "—"}</td><td class="num">${fmt(d.deltaFmaxMhz)}</td></tr>
        <tr><td>Data Delay</td><td class="num">${d.base.worstDataDelay ?? "—"}</td><td class="num">${d.head.worstDataDelay ?? "—"}</td><td class="num">${fmt(d.deltaDataDelay, " ns")}</td></tr>
      </tbody>
    </table>
  `;
}

function renderVcdPanel() {
  if (!currentVcd) return;
  const cursorEl = document.getElementById("vcdCursor");
  const radix = document.getElementById("vcdRadix").value;
  cursorEl.min = String(currentVcd.startTime);
  cursorEl.max = String(Math.max(currentVcd.startTime + 1, currentVcd.endTime));
  const t = Number(cursorEl.value);
  document.getElementById("vcdCursorLbl").textContent = `${t} ${currentVcd.timescale}`;
  document.getElementById("vcdSvg").innerHTML = renderVcdSvg(currentVcd, { width: 640, radix, cursorTime: t });
  const snap = getVcdSnapshotAt(currentVcd, t, radix);
  document.getElementById("vcdTable").innerHTML =
    `<table><thead><tr><th>Signal</th><th class="num">Bits</th><th class="num">Value @ ${t}</th></tr></thead><tbody>` +
    snap.map((s) => `<tr><td>${esc(s.fullPath)}</td><td class="num">${s.width}</td><td class="num gold">${esc(s.formatted)}</td></tr>`).join("") +
    `</tbody></table>`;
}

function renderSdcPanel(text) {
  const res = lintSdc(text);
  const clkRows = res.clocks
    .map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${c.periodNs} ns</td><td class="num gold">${c.freqMhz} MHz</td></tr>`)
    .join("");
  const diags = res.diagnostics
    .map((d) => `<div class="diag ${esc(d.severity)}"><div class="diag-t">[${esc(d.code)} L${d.line}] ${esc(d.message)}</div><div class="diag-r">${esc(d.recommendation)}</div></div>`)
    .join("");
  document.getElementById("sdcOutput").innerHTML = `
    <div class="sec-h">Status: ${esc(res.summary.status)} · ${res.clocks.length} clock(s)</div>
    <table><thead><tr><th>Clock</th><th class="num">Period</th><th class="num">Fmax</th></tr></thead><tbody>${clkRows || "<tr><td colspan='3'>None</td></tr>"}</tbody></table>
    ${diags || `<div class="diag ok"><div class="diag-t">No lint warnings.</div></div>`}
  `;
}

function routeInput(text, fileName = "pasted.txt") {
  try {
    const raw = String(text ?? "");
    const lower = fileName.toLowerCase();
    if (lower.endsWith(".vcd") || /\$enddefinitions\s+\$end/i.test(raw)) {
      const parsedVcd = parseVcd(raw);
      if (!parsedVcd.signals || parsedVcd.signals.length === 0) {
        currentVcd = null;
        document.getElementById("vcdSvg").innerHTML = "";
        document.getElementById("vcdTable").innerHTML = "";
        switchTab("vcd");
        setStatus(`No valid VCD signals found in ${fileName}.`);
        return;
      }
      currentVcd = parsedVcd;
      const cursorEl = document.getElementById("vcdCursor");
      cursorEl.min = String(currentVcd.startTime);
      cursorEl.max = String(Math.max(currentVcd.startTime + 1, currentVcd.endTime));
      cursorEl.value = String(Math.round((currentVcd.startTime + currentVcd.endTime) / 2));
      renderVcdPanel();
      switchTab("vcd");
      setStatus(`Loaded VCD: ${fileName} (${currentVcd.signals.length} signals)`);
      return;
    }
    if (lower.endsWith(".sdc") || lower.endsWith(".xdc") || (/create_clock\b/.test(raw) && !/TimeQuest|Vivado|Startpoint:|nextpnr/i.test(raw))) {
      document.getElementById("sdcInput").value = raw;
      renderSdcPanel(raw);
      switchTab("sdc");
      setStatus(`Linted SDC/XDC: ${fileName}`);
      return;
    }
    const report = parseTimingReport(raw, { fileName });
    const s = report.summary || {};
    const hasMetrics =
      s.wns !== null ||
      s.whs !== null ||
      s.fmaxMhz !== null ||
      (report.paths && report.paths.length > 0) ||
      (report.clocks && report.clocks.length > 0);
    if (!hasMetrics) {
      clearStaView(`Unrecognized timing report in ${fileName}. Drop a Quartus, Vivado, OpenSTA, or nextpnr report.`);
      switchTab("sta");
      return;
    }
    renderSta(report);
    switchTab("sta");
  } catch (err) {
    clearStaView(`Parse error in ${fileName}: ${err?.message || String(err)}`);
  }
}

// Wire UI events
document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
document.getElementById("btnPickFile").addEventListener("click", () => document.getElementById("fileInput").click());
document.getElementById("fileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  routeInput(await file.text(), file.name);
});

const dropZone = document.getElementById("dropZone");
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
dropZone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) routeInput(await file.text(), file.name);
});

document.getElementById("btnLoadDemo").addEventListener("click", () => {
  baseReport = parseTimingReport(BUILTIN_DEMO_BASE, { fileName: "dot4_comb.sta.rpt" });
  headReport = parseTimingReport(BUILTIN_DEMO_HEAD, { fileName: "dot4_pipe1.sta.rpt" });
  renderSta(baseReport);
  renderDiff();
  currentVcd = parseVcd(BUILTIN_DEMO_VCD);
  renderVcdPanel();
  document.getElementById("sdcInput").value = BUILTIN_DEMO_SDC;
  renderSdcPanel(BUILTIN_DEMO_SDC);
  setStatus("Loaded real Quartus Cyclone IV E dot4_comb vs dot4_pipe1 + AXI-Stream VCD + SDC demo.");
});

document.getElementById("btnParsePaste").addEventListener("click", () => {
  const txt = document.getElementById("staPaste").value.trim();
  if (txt) routeInput(txt, "pasted.rpt");
});

document.getElementById("btnUseBase").addEventListener("click", () => {
  if (!currentReport) return;
  baseReport = currentReport;
  renderDiff();
});
document.getElementById("btnUseHead").addEventListener("click", () => {
  if (!currentReport) return;
  headReport = currentReport;
  renderDiff();
});

document.getElementById("vcdCursor").addEventListener("input", renderVcdPanel);
document.getElementById("vcdRadix").addEventListener("change", renderVcdPanel);
document.getElementById("btnLintSdc").addEventListener("click", () => renderSdcPanel(document.getElementById("sdcInput").value));

document.getElementById("btnAnalyzePage").addEventListener("click", async () => {
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id) {
      setStatus("No active tab found.");
      return;
    }
    const injected = await api.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const MAX_CHARS = 5_000_000;
        const pres = [...document.querySelectorAll("pre")];
        let bestText = "";
        if (pres.length > 0) {
          for (const el of pres) {
            const t = el.innerText || "";
            if (t.length > bestText.length) bestText = t;
          }
        } else {
          bestText = document.body?.innerText || "";
        }
        const totalLength = bestText.length;
        const truncated = totalLength > MAX_CHARS;
        return {
          title: document.title || location.pathname.split("/").pop() || "page.rpt",
          text: truncated ? "" : bestText,
          totalLength,
          truncated,
          preCount: pres.length,
        };
      },
    });
    const res = injected?.[0]?.result;
    if (res?.truncated) {
      clearStaView(
        `Page log is ${(res.totalLength / 1e6).toFixed(2)}M chars (exceeds 5M Analyze Page limit). Download the full report and drop it here so results are never truncated.`
      );
      return;
    }
    if (res?.text && res.text.trim().length > 20) {
      routeInput(res.text, res.title);
    } else {
      setStatus("Active page did not contain readable timing/VCD/SDC text.");
    }
  } catch (err) {
    setStatus(
      `Cannot read active tab (${err?.message || "tab not granted"}). Click the TimingLens toolbar icon while on the target tab to grant activeTab access, or drop a local file.`
    );
  }
});

// Auto-load demo on first open so users immediately see live real Quartus data
document.getElementById("btnLoadDemo").click();
