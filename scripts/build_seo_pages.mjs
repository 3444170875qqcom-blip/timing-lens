#!/usr/bin/env node
/**
 * TimingLens v0.5.0 — Programmatic SEO Generator
 * Parses real reports in samples/ using src/lib/, copies pure-ESM engine into landing/engine/,
 * generates 12 standalone interactive pSEO pages in landing/tools/*.html,
 * writes landing/sitemap.xml (13 URLs), and injects the live directory into landing/index.html.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseTimingReport } from "../src/lib/sta_parser.js";
import { parseVcd, renderVcdSvg } from "../src/lib/vcd_parser.js";
import { lintSdc } from "../src/lib/sdc_lint.js";
import { diffReports, diagnoseBottlenecks, exportCriticalPathSvg } from "../src/lib/analyzer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SAMPLES_DIR = path.join(ROOT, "samples");
const LANDING_DIR = path.join(ROOT, "landing");
const TOOLS_DIR = path.join(LANDING_DIR, "tools");
const ENGINE_DIR = path.join(LANDING_DIR, "engine");
const SITE_ORIGIN = (process.env.SITE_ORIGIN || "https://3444170875qqcom-blip.github.io/timing-lens").replace(/\/+$/, "");

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(obj) {
  return JSON.stringify(obj).replace(/<\//g, "<\\/");
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyEngineToLanding() {
  ensureDir(ENGINE_DIR);
  for (const name of ["sta_parser.js", "vcd_parser.js", "sdc_lint.js", "analyzer.js"]) {
    fs.copyFileSync(path.join(ROOT, "src", "lib", name), path.join(ENGINE_DIR, name));
  }
}

function loadSample(name) {
  return fs.readFileSync(path.join(SAMPLES_DIR, name), "utf8");
}

function pageShell({ slug, title, description, kicker, h1, lead, bodyHtml, scriptHtml = "" }) {
  const canonical = `${SITE_ORIGIN}/tools/${slug}.html`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)} — TimingLens v0.5</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${esc(canonical)}" />
  <style>
    :root {
      --paper: #f7f4ee; --paper-2: #efeae0; --ink: #16191c; --ink-dim: #525962;
      --line: #d7d0c3; --dark: #111315; --dark-2: #191d21;
      --gold: #8c5e1a; --gold-bright: #d49a3a; --green: #4fb37c; --red: #e06c75;
      --serif: Georgia, "Times New Roman", serif;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      --mono: "JetBrains Mono", "Cascadia Mono", Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--sans); font-size: 15px; line-height: 1.62; }
    .wrap { max-width: 960px; margin: 0 auto; padding: 0 22px; }
    header { border-bottom: 1px solid var(--line); padding: 15px 0; }
    .nav { display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; }
    .logo { font-family: var(--mono); font-weight: 700; font-size: 14.5px; color: var(--ink); text-decoration: none; display: inline-flex; align-items: center; gap: 8px; }
    .logo-sq { width: 12px; height: 12px; border: 2px solid var(--gold); background: linear-gradient(135deg, var(--gold) 0 42%, transparent 42%); }
    .nav a.back { font-family: var(--mono); font-size: 12.5px; color: var(--gold); text-decoration: none; }
    .hero { padding: 36px 0 26px; border-bottom: 1px solid var(--line); }
    .kicker { font-family: var(--mono); font-size: 11.5px; text-transform: uppercase; letter-spacing: 1px; color: var(--gold); margin-bottom: 10px; }
    h1 { font-family: var(--serif); font-size: clamp(26px, 4vw, 38px); font-weight: 400; line-height: 1.18; margin: 0 0 12px; }
    .lead { color: var(--ink-dim); margin: 0; max-width: 740px; }
    section.sec { padding: 30px 0; border-bottom: 1px solid var(--line); }
    h2 { font-family: var(--serif); font-size: 22px; font-weight: 400; margin: 0 0 12px; }
    .console { background: var(--dark); color: #e6eaee; border: 1px solid #262b31; border-radius: 4px; padding: 16px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .kpi { background: var(--dark-2); border: 1px solid #2a3138; padding: 11px 13px; border-radius: 3px; }
    .kpi-l { font-family: var(--mono); font-size: 10.5px; color: #8c96a1; text-transform: uppercase; }
    .kpi-v { font-family: var(--mono); font-size: 18px; font-weight: 700; margin-top: 3px; }
    .pos { color: var(--green); } .neg { color: var(--red); } .gold { color: var(--gold-bright); }
    .svg-box { overflow-x: auto; border: 1px solid #262b31; border-radius: 3px; background: #0d0f12; padding: 6px; margin-bottom: 14px; }
    .svg-box svg { max-width: 100%; height: auto; display: block; }
    table { width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 12.5px; background: #fff; border: 1px solid var(--line); margin-bottom: 14px; }
    .console table { background: var(--dark-2); border-color: #2a3138; color: #dce3ea; }
    th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; }
    .console th, .console td { border-bottom-color: #222830; }
    th { font-weight: 700; background: var(--paper-2); }
    .console th { background: #14181c; color: #8c96a1; }
    .num { text-align: right; white-space: nowrap; }
    textarea, input[type="text"], input[type="number"], select {
      background: #0d0f12; color: #e6eaee; border: 1px solid #303740; border-radius: 3px;
      padding: 8px 10px; font-family: var(--mono); font-size: 12.5px;
    }
    textarea { width: 100%; resize: vertical; }
    .btn { background: var(--gold-bright); color: #111315; border: none; font-family: var(--mono); font-weight: 700; font-size: 12.5px; padding: 8px 14px; border-radius: 3px; cursor: pointer; }
    .btn-ghost { background: transparent; color: #e6eaee; border: 1px solid #303740; font-family: var(--mono); font-size: 12px; padding: 7px 12px; border-radius: 3px; cursor: pointer; }
    .diag { background: var(--dark-2); border-left: 3px solid var(--gold-bright); padding: 10px 12px; margin-bottom: 8px; font-size: 13px; }
    .diag.critical, .diag.error { border-left-color: var(--red); }
    .diag.ok { border-left-color: var(--green); }
    .field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 14px; }
    .field-box { background: var(--dark-2); border: 1px solid #2a3138; padding: 10px; border-radius: 3px; }
    .field-box label { display: block; font-family: var(--mono); font-size: 11px; color: #8c96a1; margin-bottom: 5px; }
    .field-box input { width: 100%; }
    footer { padding: 24px 0 40px; font-size: 13px; color: var(--ink-dim); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
    footer a { color: var(--gold); text-decoration: none; }
  </style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <a class="logo" href="../index.html"><span class="logo-sq"></span>TimingLens v0.5</a>
      <a class="back" href="../index.html">&larr; All 12 Timing Tools</a>
    </div>
  </header>
  <main>
    <section class="hero">
      <div class="wrap">
        <div class="kicker">${esc(kicker)}</div>
        <h1>${esc(h1)}</h1>
        <p class="lead">${esc(lead)}</p>
      </div>
    </section>
    ${bodyHtml}
  </main>
  <footer>
    <div class="wrap" style="display:flex;justify-content:space-between;width:100%;flex-wrap:wrap;gap:12px;">
      <div>TimingLens v0.5.0 · 100% Local Zero-Upload Hardware Timing Toolkit</div>
      <div style="display:flex;gap:14px;">
        <a href="../index.html">Home</a>
        <a href="../privacy.html">Privacy</a>
        <a href="https://github.com/3444170875qqcom-blip/timing-lens">GitHub</a>
      </div>
    </div>
  </footer>
  ${scriptHtml}
</body>
</html>`;
}

function buildQuartusCasePage({ slug, report, baseReport, tag, title, subtitle }) {
  const s = report.summary;
  const svg = exportCriticalPathSvg(report, { width: 880, maxPaths: 8 });
  const diags = diagnoseBottlenecks(report);
  const diff = baseReport ? diffReports(baseReport, report) : null;
  const setupPaths = report.paths.filter((p) => p.type === "setup" && p.corner === report.corners[0]?.name).slice(0, 10);

  const cornersHtml = report.corners
    .map(
      (c) => `<tr>
      <td>${esc(c.name)}</td>
      <td class="num">${c.fmaxMhz !== null ? c.fmaxMhz.toFixed(2) + " MHz" : "—"}</td>
      <td class="num ${c.wns < 0 ? "neg" : "pos"}">${c.wns !== null ? c.wns.toFixed(3) : "—"}</td>
      <td class="num">${c.tns !== null ? c.tns.toFixed(3) : "—"}</td>
      <td class="num">${c.whs !== null ? c.whs.toFixed(3) : "—"}</td>
    </tr>`
    )
    .join("");

  const pathsHtml = setupPaths
    .map(
      (p) => `<tr>
      <td class="num ${p.slack < 0 ? "neg" : "pos"}">${p.slack.toFixed(3)}</td>
      <td>${esc(p.from)}</td>
      <td>${esc(p.to)}</td>
      <td class="num">${p.dataDelay !== null ? p.dataDelay.toFixed(3) : "—"}</td>
      <td class="num">${p.clockSkew !== null ? p.clockSkew.toFixed(3) : "—"}</td>
    </tr>`
    )
    .join("");

  const diffBanner = diff
    ? `<section class="sec"><div class="wrap">
        <h2>Pipeline Closure Delta vs <code>${esc(baseReport.designName)}</code> (${esc(diff.verdict)})</h2>
        <div class="console">
          <div class="kpi-grid">
            <div class="kpi"><div class="kpi-l">Delta Fmax</div><div class="kpi-v ${diff.deltaFmaxMhz >= 0 ? "pos" : "neg"}">${diff.deltaFmaxMhz >= 0 ? "+" : ""}${diff.deltaFmaxMhz} MHz</div></div>
            <div class="kpi"><div class="kpi-l">Delta Setup WNS</div><div class="kpi-v ${diff.deltaWns >= 0 ? "pos" : "neg"}">${diff.deltaWns >= 0 ? "+" : ""}${diff.deltaWns} ns</div></div>
            <div class="kpi"><div class="kpi-l">Delta Setup TNS</div><div class="kpi-v ${diff.deltaTns >= 0 ? "pos" : "neg"}">${diff.deltaTns >= 0 ? "+" : ""}${diff.deltaTns} ns</div></div>
            <div class="kpi"><div class="kpi-l">Delta Critical Delay</div><div class="kpi-v ${diff.deltaDataDelay <= 0 ? "pos" : "neg"}">${diff.deltaDataDelay >= 0 ? "+" : ""}${diff.deltaDataDelay} ns</div></div>
          </div>
        </div>
      </div></section>`
    : "";

  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>Measured Sign-Off Summary (${esc(report.device)})</h2>
      <div class="console">
        <div class="kpi-grid">
          <div class="kpi"><div class="kpi-l">Status</div><div class="kpi-v ${s.status === "MET" ? "pos" : "neg"}">${esc(s.status)}</div></div>
          <div class="kpi"><div class="kpi-l">Slow 85C Fmax</div><div class="kpi-v gold">${s.fmaxMhz !== null ? s.fmaxMhz.toFixed(2) + " MHz" : "N/A"}</div></div>
          <div class="kpi"><div class="kpi-l">Setup WNS</div><div class="kpi-v ${s.wns < 0 ? "neg" : "pos"}">${s.wns > 0 ? "+" : ""}${s.wns.toFixed(3)} ns</div></div>
          <div class="kpi"><div class="kpi-l">Setup TNS</div><div class="kpi-v ${s.tns < 0 ? "neg" : "pos"}">${s.tns.toFixed(3)} ns</div></div>
          <div class="kpi"><div class="kpi-l">Hold WHS</div><div class="kpi-v pos">+${s.whs.toFixed(3)} ns</div></div>
        </div>
        <div class="svg-box">${svg}</div>
        ${diags.map((d) => `<div class="diag ${esc(d.severity)}"><strong>[${esc(d.category)}]</strong> ${esc(d.title)}<div style="color:#9aa4af;margin-top:3px;">${esc(d.recommendation)}</div></div>`).join("")}
      </div>
    </div></section>
    ${diffBanner}
    <section class="sec"><div class="wrap">
      <h2>Multi-Corner Breakdown (Slow 85C / Slow 0C / Fast 0C)</h2>
      <table><thead><tr><th>Corner</th><th class="num">Fmax</th><th class="num">WNS (ns)</th><th class="num">TNS (ns)</th><th class="num">WHS (ns)</th></tr></thead><tbody>${cornersHtml}</tbody></table>
      <h2>Top 10 Setup Paths (Slow 1200mV 85C Model)</h2>
      <table><thead><tr><th class="num">Slack (ns)</th><th>From Node</th><th>To Node</th><th class="num">Data Delay (ns)</th><th class="num">Clock Skew (ns)</th></tr></thead><tbody>${pathsHtml}</tbody></table>
      <h2>Interactive Target Clock Margin Estimator</h2>
      <div class="console">
        <div class="field-grid">
          <div class="field-box"><label>Target Clock Frequency (MHz)</label><input id="estFreq" type="number" value="100" min="10" max="500" step="5"/></div>
          <div class="field-box"><label>Measured Fmax (MHz)</label><input id="estFmax" type="number" value="${s.fmaxMhz}" readonly/></div>
          <div class="field-box"><label>Estimated Slack Margin</label><div id="estOut" class="kpi-v gold" style="padding-top:4px;"></div></div>
        </div>
      </div>
    </div></section>
  `;

  const scriptHtml = `<script>
    const fmax = ${Number(s.fmaxMhz || 100)};
    const freqEl = document.getElementById("estFreq");
    const outEl = document.getElementById("estOut");
    function calc() {
      const f = Math.max(1, Number(freqEl.value) || 100);
      const tReq = 1000 / f;
      const tMin = 1000 / fmax;
      const slack = tReq - tMin;
      outEl.textContent = (slack >= 0 ? "+" : "") + slack.toFixed(3) + " ns (" + (slack >= 0 ? "MET" : "VIOLATED") + ")";
      outEl.className = "kpi-v " + (slack >= 0 ? "pos" : "neg");
    }
    freqEl.addEventListener("input", calc);
    calc();
  </script>`;

  return {
    slug,
    tag,
    title,
    meta: `${s.status} · ${s.fmaxMhz} MHz Fmax · WNS ${s.wns} ns`,
    html: pageShell({
      slug,
      title,
      description: `${title}: real Quartus TimeQuest EP4CE6F17C8 report analysis — Fmax ${s.fmaxMhz} MHz, Setup WNS ${s.wns} ns, TNS ${s.tns} ns.`,
      kicker: `Real Quartus TimeQuest Report · Cyclone IV E EP4CE6F17C8`,
      h1: title,
      lead: subtitle,
      bodyHtml,
      scriptHtml,
    }),
  };
}

function buildInteractiveStaPage({ slug, tag, title, lead, defaultSampleText, vendorHint }) {
  const parsed = parseTimingReport(defaultSampleText);
  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>Live Zero-Upload ${esc(vendorHint)} Parser &amp; Waterfall</h2>
      <div class="console">
        <div style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <span style="font-family:var(--mono);font-size:12px;color:#9aa4af;">Paste any ${esc(vendorHint)} report or drop a <code>.rpt</code> file below:</span>
          <div style="display:flex;gap:8px;">
            <input id="rptFile" type="file" accept=".rpt,.txt,.log" style="font-size:11.5px;"/>
            <button id="btnRun" class="btn" type="button">Analyze Locally</button>
          </div>
        </div>
        <textarea id="rptInput" rows="10">${esc(defaultSampleText)}</textarea>
        <div id="staKpis" class="kpi-grid" style="margin-top:14px;"></div>
        <div id="staSvg" class="svg-box"></div>
        <div id="staDiags"></div>
      </div>
    </div></section>
  `;

  const scriptHtml = `<script type="module">
    import { parseTimingReport } from "../engine/sta_parser.js";
    import { diagnoseBottlenecks, exportCriticalPathSvg } from "../engine/analyzer.js";

    function run() {
      const text = document.getElementById("rptInput").value;
      const r = parseTimingReport(text);
      const s = r.summary;
      document.getElementById("staKpis").innerHTML = \`
        <div class="kpi"><div class="kpi-l">Design / Status</div><div class="kpi-v \${s.status === "MET" ? "pos" : "neg"}">\${r.designName} · \${s.status}</div></div>
        <div class="kpi"><div class="kpi-l">Setup WNS</div><div class="kpi-v \${s.wns < 0 ? "neg" : "pos"}">\${s.wns !== null ? s.wns.toFixed(3) + " ns" : "N/A"}</div></div>
        <div class="kpi"><div class="kpi-l">Derived Fmax</div><div class="kpi-v gold">\${s.fmaxMhz !== null ? s.fmaxMhz.toFixed(2) + " MHz" : "N/A"}</div></div>
        <div class="kpi"><div class="kpi-l">Hold WHS</div><div class="kpi-v">\${s.whs !== null ? s.whs.toFixed(3) + " ns" : "N/A"}</div></div>
      \`;
      document.getElementById("staSvg").innerHTML = exportCriticalPathSvg(r, { width: 880 });
      document.getElementById("staDiags").innerHTML = diagnoseBottlenecks(r)
        .map(d => \`<div class="diag \${d.severity}"><strong>[\${d.category}]</strong> \${d.title}<div style="color:#9aa4af;margin-top:3px;">\${d.recommendation}</div></div>\`).join("");
    }
    document.getElementById("btnRun").addEventListener("click", run);
    document.getElementById("rptFile").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      document.getElementById("rptInput").value = await f.text();
      run();
    });
    run();
  </script>`;

  return {
    slug,
    tag,
    title,
    meta: `Sample: ${parsed.designName} · WNS ${parsed.summary.wns} ns · Fmax ${parsed.summary.fmaxMhz} MHz`,
    html: pageShell({
      slug,
      title,
      description: `${title} — free browser-based zero-upload STA timing report parser, critical-path waterfall SVG, and closure diagnostics.`,
      kicker: `Interactive Browser Tool · 100% Local`,
      h1: title,
      lead,
      bodyHtml,
      scriptHtml,
    }),
  };
}

function buildVcdToolPage(axisText, cdcText) {
  const slug = "vcd-waveform-viewer";
  const title = "Online Zero-Upload VCD Waveform Viewer";
  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>Drop Any IEEE 1364 <code>.vcd</code> File — Zoom, Scrub &amp; Export SVG</h2>
      <div class="console">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
          <button id="btnLoadAxis" class="btn-ghost" type="button">Load AXI-Stream Sample</button>
          <button id="btnLoadCdc" class="btn-ghost" type="button">Load Async FIFO CDC Sample</button>
          <input id="vcdFile" type="file" accept=".vcd,.txt" style="font-size:11.5px;"/>
          <label style="font-family:var(--mono);font-size:12px;">Zoom:
            <select id="vcdZoom"><option value="1">1x (Full)</option><option value="2">2x</option><option value="4">4x</option></select>
          </label>
          <label style="font-family:var(--mono);font-size:12px;">Radix:
            <select id="vcdRadix"><option value="hex">Hex</option><option value="bin">Binary</option><option value="dec">Decimal</option></select>
          </label>
        </div>
        <div style="margin-bottom:10px;font-family:var(--mono);font-size:12px;">
          Cursor Time: <input id="vcdCursor" type="range" min="0" max="100" value="35" style="width:280px;vertical-align:middle;"/> <strong id="vcdTimeLbl" class="gold">35 ns</strong>
        </div>
        <div id="vcdSvg" class="svg-box"></div>
        <div id="vcdSnapTable"></div>
      </div>
    </div></section>
  `;
  const scriptHtml = `<script type="module">
    import { parseVcd, getVcdSnapshotAt, renderVcdSvg } from "../engine/vcd_parser.js";
    const AXIS = ${safeJson(axisText)};
    const CDC = ${safeJson(cdcText)};
    let vcd = parseVcd(AXIS);

    function draw() {
      const cursorEl = document.getElementById("vcdCursor");
      cursorEl.min = String(vcd.startTime);
      cursorEl.max = String(Math.max(vcd.startTime + 1, vcd.endTime));
      const t = Number(cursorEl.value);
      const zoom = Number(document.getElementById("vcdZoom").value) || 1;
      const radix = document.getElementById("vcdRadix").value;
      const span = Math.max(1, (vcd.endTime - vcd.startTime) / zoom);
      const t0 = Math.max(vcd.startTime, Math.min(vcd.endTime - span, t - span / 2));
      const t1 = Math.min(vcd.endTime, t0 + span);
      document.getElementById("vcdTimeLbl").textContent = t + " " + vcd.timescale;
      document.getElementById("vcdSvg").innerHTML = renderVcdSvg(vcd, { width: 880, startTime: t0, endTime: t1, radix, cursorTime: t });
      const snap = getVcdSnapshotAt(vcd, t, radix);
      document.getElementById("vcdSnapTable").innerHTML = "<table><thead><tr><th>Signal Path</th><th class='num'>Width</th><th class='num'>Value @ " + t + "</th></tr></thead><tbody>" +
        snap.map(s => "<tr><td>" + s.fullPath + "</td><td class='num'>" + s.width + "b</td><td class='num gold'>" + s.formatted + "</td></tr>").join("") + "</tbody></table>";
    }
    document.getElementById("btnLoadAxis").addEventListener("click", () => { vcd = parseVcd(AXIS); draw(); });
    document.getElementById("btnLoadCdc").addEventListener("click", () => { vcd = parseVcd(CDC); draw(); });
    document.getElementById("vcdFile").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (f) { vcd = parseVcd(await f.text()); draw(); }
    });
    document.getElementById("vcdCursor").addEventListener("input", draw);
    document.getElementById("vcdZoom").addEventListener("change", draw);
    document.getElementById("vcdRadix").addEventListener("change", draw);
    draw();
  </script>`;

  return {
    slug,
    tag: "VCD Waveform",
    title,
    meta: "IEEE 1364 .vcd · Zoom, cursor scrubber, Hex/Bin/Dec",
    html: pageShell({
      slug,
      title,
      description: "Free local browser IEEE 1364 .vcd waveform viewer with zoom, cursor inspection, hex/bin/dec radix switching, and SVG export.",
      kicker: "IEEE 1364 VCD Viewer · Zero Cloud Upload",
      h1: title,
      lead: "Inspect Icarus Verilog, Verilator, ModelSim, and Questa VCD dumps offline in your browser with interactive cursor value readout.",
      bodyHtml,
      scriptHtml,
    }),
  };
}

function buildSdcToolPage(sdcText) {
  const slug = "sdc-xdc-linter";
  const title = "SDC / XDC Timing Constraint Linter & Clock Calculator";
  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>Audit Quartus <code>.sdc</code> &amp; Vivado <code>.xdc</code> Before Place-and-Route</h2>
      <div class="console">
        <textarea id="sdcBox" rows="8">${esc(sdcText)}</textarea>
        <div style="margin:10px 0 14px;display:flex;gap:8px;">
          <button id="btnLint" class="btn" type="button">Lint Constraints</button>
          <button id="btnCdcExample" class="btn-ghost" type="button">Load Multi-Clock CDC Example</button>
        </div>
        <div id="sdcOut"></div>
      </div>
    </div></section>
  `;
  const scriptHtml = `<script type="module">
    import { lintSdc } from "../engine/sdc_lint.js";
    const CDC_EX = \`create_clock -name sys_clk -period 5.000 [get_ports {sys_clk}]
create_clock -name spi_clk -period 40.000 [get_ports {spi_clk}]
set_false_path -from [all_inputs]\`;
    function run() {
      const res = lintSdc(document.getElementById("sdcBox").value);
      const clks = res.clocks.map(c => \`<tr><td>\${c.name}</td><td class="num">\${c.periodNs} ns</td><td class="num gold">\${c.freqMhz} MHz</td><td>L\${c.line}</td></tr>\`).join("");
      const diags = res.diagnostics.map(d => \`<div class="diag \${d.severity}"><strong>[\${d.severity.toUpperCase()} · \${d.code} · L\${d.line}]</strong> \${d.message}<div style="color:#9aa4af;margin-top:3px;">\${d.recommendation}</div></div>\`).join("");
      document.getElementById("sdcOut").innerHTML = \`
        <div class="kpi-grid">
          <div class="kpi"><div class="kpi-l">Lint Status</div><div class="kpi-v \${res.summary.status === "PASS" ? "pos" : res.summary.status === "FAIL" ? "neg" : "gold"}">\${res.summary.status}</div></div>
          <div class="kpi"><div class="kpi-l">Clocks</div><div class="kpi-v">\${res.clocks.length}</div></div>
          <div class="kpi"><div class="kpi-l">Errors / Warnings</div><div class="kpi-v">\${res.summary.errors} / \${res.summary.warnings}</div></div>
        </div>
        <table><thead><tr><th>Clock</th><th class="num">Period</th><th class="num">Target Fmax</th><th>Line</th></tr></thead><tbody>\${clks || "<tr><td colspan='4'>None</td></tr>"}</tbody></table>
        \${diags || '<div class="diag ok"><strong>Clean!</strong> No lint warnings detected.</div>'}
      \`;
    }
    document.getElementById("btnLint").addEventListener("click", run);
    document.getElementById("btnCdcExample").addEventListener("click", () => { document.getElementById("sdcBox").value = CDC_EX; run(); });
    run();
  </script>`;

  return {
    slug,
    tag: "SDC / XDC Lint",
    title,
    meta: "Catches missing I/O delays, CDC clocks & risky false paths",
    html: pageShell({
      slug,
      title,
      description: "Zero-upload SDC and XDC timing constraint linter: detect missing I/O delays, missing clock uncertainty, unconstrained CDC domains, and wildcard false paths.",
      kicker: "Constraint Verification · Quartus SDC & Vivado XDC",
      h1: title,
      lead: "Validate clock definitions, target Fmax, I/O budgets, clock uncertainty, and multi-clock CDC groups locally before synthesis.",
      bodyHtml,
      scriptHtml,
    }),
  };
}

function buildDiffToolPage(baseText, headText) {
  const slug = "timing-diff-tool";
  const title = "Before / After Timing Report Diff Tool";
  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>Compare Two STA Reports (Quartus / Vivado / OpenSTA)</h2>
      <div class="console">
        <div class="field-grid">
          <div>
            <label style="font-family:var(--mono);font-size:11.5px;color:#8c96a1;display:block;margin-bottom:5px;">Baseline Report (Default: real dot4_comb.sta.rpt)</label>
            <textarea id="diffBase" rows="7">${esc(baseText.slice(0, 9000))}</textarea>
          </div>
          <div>
            <label style="font-family:var(--mono);font-size:11.5px;color:#8c96a1;display:block;margin-bottom:5px;">Head Report (Default: real dot4_pipe1.sta.rpt)</label>
            <textarea id="diffHead" rows="7">${esc(headText.slice(0, 9000))}</textarea>
          </div>
        </div>
        <button id="btnDiff" class="btn" type="button" style="margin-bottom:14px;">Compute Timing Diff</button>
        <div id="diffRes"></div>
      </div>
    </div></section>
  `;
  const scriptHtml = `<script type="module">
    import { parseTimingReport } from "../engine/sta_parser.js";
    import { diffReports } from "../engine/analyzer.js";
    function run() {
      const b = parseTimingReport(document.getElementById("diffBase").value, { fileName: "base.rpt" });
      const h = parseTimingReport(document.getElementById("diffHead").value, { fileName: "head.rpt" });
      const d = diffReports(b, h);
      const f = (v, u = "") => v === null || v === undefined ? "—" : (v > 0 ? "+" : "") + v + u;
      document.getElementById("diffRes").innerHTML = \`
        <div class="kpi-grid">
          <div class="kpi"><div class="kpi-l">Verdict</div><div class="kpi-v \${d.verdict === "IMPROVED" ? "pos" : d.verdict === "REGRESSED" ? "neg" : "gold"}">\${d.verdict}</div></div>
          <div class="kpi"><div class="kpi-l">Delta Fmax</div><div class="kpi-v \${d.deltaFmaxMhz >= 0 ? "pos" : "neg"}">\${f(d.deltaFmaxMhz, " MHz")}</div></div>
          <div class="kpi"><div class="kpi-l">Delta WNS</div><div class="kpi-v \${d.deltaWns >= 0 ? "pos" : "neg"}">\${f(d.deltaWns, " ns")}</div></div>
          <div class="kpi"><div class="kpi-l">Delta Data Delay</div><div class="kpi-v \${d.deltaDataDelay <= 0 ? "pos" : "neg"}">\${f(d.deltaDataDelay, " ns")}</div></div>
        </div>
        <table>
          <thead><tr><th>Metric</th><th class="num">Base (\${d.baseDesign})</th><th class="num">Head (\${d.headDesign})</th><th class="num">Delta</th></tr></thead>
          <tbody>
            <tr><td>Setup WNS (ns)</td><td class="num">\${d.base.wns ?? "—"}</td><td class="num">\${d.head.wns ?? "—"}</td><td class="num">\${f(d.deltaWns)}</td></tr>
            <tr><td>Setup TNS (ns)</td><td class="num">\${d.base.tns ?? "—"}</td><td class="num">\${d.head.tns ?? "—"}</td><td class="num">\${f(d.deltaTns)}</td></tr>
            <tr><td>Fmax (MHz)</td><td class="num">\${d.base.fmaxMhz ?? "—"}</td><td class="num">\${d.head.fmaxMhz ?? "—"}</td><td class="num">\${f(d.deltaFmaxMhz)}</td></tr>
            <tr><td>Worst Data Delay (ns)</td><td class="num">\${d.base.worstDataDelay ?? "—"}</td><td class="num">\${d.head.worstDataDelay ?? "—"}</td><td class="num">\${f(d.deltaDataDelay)}</td></tr>
          </tbody>
        </table>
      \`;
    }
    document.getElementById("btnDiff").addEventListener("click", run);
    run();
  </script>`;

  return {
    slug,
    tag: "Timing Diff",
    title,
    meta: "Side-by-side WNS, TNS, Fmax & endpoint regression diff",
    html: pageShell({
      slug,
      title,
      description: "Compare baseline vs head FPGA/ASIC timing reports locally to quantify delta WNS, delta TNS, delta Fmax, and data path improvements.",
      kicker: "Regression Comparison · Zero Upload",
      h1: title,
      lead: "Paste or drop two Quartus, Vivado, or OpenSTA reports to verify whether your RTL pipelining or constraint changes closed timing.",
      bodyHtml,
      scriptHtml,
    }),
  };
}

function buildSlackCalcPage() {
  const slug = "setup-hold-slack-calculator";
  const title = "Interactive Setup / Hold Slack, Fmax & Clock Skew Calculator";
  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>Static Timing Margin Equations (Live Calculator)</h2>
      <div class="console">
        <div class="field-grid">
          <div class="field-box"><label>Clock Period T_clk (ns)</label><input id="cPeriod" type="number" step="0.1" value="10.0"/></div>
          <div class="field-box"><label>T_co / Launch Delay (ns)</label><input id="cTco" type="number" step="0.05" value="0.45"/></div>
          <div class="field-box"><label>Max Comb + Route Delay (ns)</label><input id="cCombMax" type="number" step="0.1" value="7.50"/></div>
          <div class="field-box"><label>Min Comb + Route Delay (ns)</label><input id="cCombMin" type="number" step="0.05" value="0.35"/></div>
          <div class="field-box"><label>Clock Skew (T_latch - T_launch, ns)</label><input id="cSkew" type="number" step="0.05" value="0.05"/></div>
          <div class="field-box"><label>Clock Uncertainty (ns)</label><input id="cUnc" type="number" step="0.05" value="0.15"/></div>
          <div class="field-box"><label>Setup Time T_su (ns)</label><input id="cTsu" type="number" step="0.05" value="0.20"/></div>
          <div class="field-box"><label>Hold Time T_h (ns)</label><input id="cTh" type="number" step="0.05" value="0.12"/></div>
        </div>
        <div id="calcOut" class="kpi-grid"></div>
      </div>
    </div></section>
  `;
  const scriptHtml = `<script>
    const ids = ["cPeriod", "cTco", "cCombMax", "cCombMin", "cSkew", "cUnc", "cTsu", "cTh"];
    function update() {
      const v = Object.fromEntries(ids.map(id => [id, Number(document.getElementById(id).value) || 0]));
      const setupArrival = v.cTco + v.cCombMax;
      const setupReq = v.cPeriod + v.cSkew - v.cUnc - v.cTsu;
      const setupSlack = setupReq - setupArrival;
      const holdArrival = v.cTco + v.cCombMin;
      const holdReq = v.cSkew + v.cUnc + v.cTh;
      const holdSlack = holdArrival - holdReq;
      const minPeriod = Math.max(0.01, setupArrival - v.cSkew + v.cUnc + v.cTsu);
      const fmax = 1000 / minPeriod;
      document.getElementById("calcOut").innerHTML = \`
        <div class="kpi"><div class="kpi-l">Setup Slack</div><div class="kpi-v \${setupSlack >= 0 ? "pos" : "neg"}">\${setupSlack >= 0 ? "+" : ""}\${setupSlack.toFixed(3)} ns</div></div>
        <div class="kpi"><div class="kpi-l">Hold Slack</div><div class="kpi-v \${holdSlack >= 0 ? "pos" : "neg"}">\${holdSlack >= 0 ? "+" : ""}\${holdSlack.toFixed(3)} ns</div></div>
        <div class="kpi"><div class="kpi-l">Achievable Fmax</div><div class="kpi-v gold">\${fmax.toFixed(2)} MHz</div></div>
        <div class="kpi"><div class="kpi-l">Min Period</div><div class="kpi-v">\${minPeriod.toFixed(3)} ns</div></div>
      \`;
    }
    ids.forEach(id => document.getElementById(id).addEventListener("input", update));
    update();
  </script>`;

  return {
    slug,
    tag: "Calculator",
    title,
    meta: "Setup/Hold slack, clock uncertainty, skew & Fmax equations",
    html: pageShell({
      slug,
      title,
      description: "Interactive FPGA and ASIC Setup Slack, Hold Slack, Clock Skew, Uncertainty, and Fmax calculator.",
      kicker: "Interactive STA Formula Workbench",
      h1: title,
      lead: "Calculate exact Setup Slack, Hold Slack, Minimum Clock Period, and Fmax from launch Tco, combinational delay, skew, and jitter.",
      bodyHtml,
      scriptHtml,
    }),
  };
}

function buildPipelineGuidePage(reports) {
  const slug = "fpga-pipeline-fmax-guide";
  const title = "FPGA Pipeline Closure Benchmark Guide (Real Cyclone IV E Data)";
  const rowsHtml = reports
    .map((r) => {
      const worst = r.paths.find((p) => p.type === "setup");
      return `<tr>
        <td><code>${esc(r.designName)}</code></td>
        <td class="num ${r.summary.status === "MET" ? "pos" : "neg"}">${esc(r.summary.status)}</td>
        <td class="num gold">${r.summary.fmaxMhz.toFixed(2)} MHz</td>
        <td class="num ${r.summary.wns < 0 ? "neg" : "pos"}">${r.summary.wns > 0 ? "+" : ""}${r.summary.wns.toFixed(3)} ns</td>
        <td class="num">${r.summary.tns.toFixed(3)} ns</td>
        <td class="num">${worst?.dataDelay !== null ? worst.dataDelay.toFixed(3) + " ns" : "—"}</td>
      </tr>`;
    })
    .join("");

  const bodyHtml = `
    <section class="sec"><div class="wrap">
      <h2>5-Build Real Quartus Benchmark Table (EP4CE6F17C8 · 100 MHz Target)</h2>
      <table>
        <thead><tr><th>RTL Variant</th><th class="num">Status</th><th class="num">Slow 85C Fmax</th><th class="num">Setup WNS</th><th class="num">Setup TNS</th><th class="num">Worst Data Delay</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <h2>Interactive Pipeline Stage Fmax Estimator</h2>
      <div class="console">
        <div class="field-grid">
          <div class="field-box"><label>Unpipelined Comb Delay (ns)</label><input id="pComb" type="number" step="0.2" value="12.5"/></div>
          <div class="field-box"><label>Pipeline Stages (N)</label><input id="pStages" type="number" min="1" max="8" value="2"/></div>
          <div class="field-box"><label>Per-Stage Register Overhead (ns)</label><input id="pReg" type="number" step="0.1" value="0.9"/></div>
          <div class="field-box"><label>Imbalance Factor (1.0 - 1.4)</label><input id="pImb" type="number" step="0.05" value="1.15"/></div>
        </div>
        <div id="pOut" class="kpi-grid"></div>
      </div>
    </div></section>
  `;
  const scriptHtml = `<script>
    const ids = ["pComb", "pStages", "pReg", "pImb"];
    function run() {
      const comb = Math.max(0.5, Number(document.getElementById("pComb").value) || 12.5);
      const n = Math.max(1, Number(document.getElementById("pStages").value) || 1);
      const reg = Math.max(0.1, Number(document.getElementById("pReg").value) || 0.9);
      const imb = Math.max(1.0, Number(document.getElementById("pImb").value) || 1.15);
      const baseFmax = 1000 / (comb + reg);
      const stagePeriod = (comb / n) * imb + reg;
      const newFmax = 1000 / stagePeriod;
      const gainPct = ((newFmax - baseFmax) / baseFmax) * 100;
      document.getElementById("pOut").innerHTML = \`
        <div class="kpi"><div class="kpi-l">Baseline Fmax (1 Stage)</div><div class="kpi-v">\${baseFmax.toFixed(1)} MHz</div></div>
        <div class="kpi"><div class="kpi-l">Pipelined Fmax (\${n} Stages)</div><div class="kpi-v gold">\${newFmax.toFixed(1)} MHz</div></div>
        <div class="kpi"><div class="kpi-l">Speedup</div><div class="kpi-v pos">+\${gainPct.toFixed(1)}%</div></div>
        <div class="kpi"><div class="kpi-l">Stage Period</div><div class="kpi-v">\${stagePeriod.toFixed(2)} ns</div></div>
      \`;
    }
    ids.forEach(id => document.getElementById(id).addEventListener("input", run));
    run();
  </script>`;

  return {
    slug,
    tag: "Benchmark Guide",
    title,
    meta: "dot4_comb vs dot4_pipe1 vs dot4_pipe2 + interactive estimator",
    html: pageShell({
      slug,
      title,
      description: "Real Intel Quartus Cyclone IV E pipelining benchmarks comparing combinational vs 1-stage and 2-stage MAC designs, plus an interactive Fmax estimator.",
      kicker: "Measured FPGA Architecture Guide",
      h1: title,
      lead: "Why 1-stage pipelining lifted dot4 from 79.09 MHz to 125.19 MHz (+58.3%), and why a 2nd stage hit I/O pad routing limits on Cyclone IV E.",
      bodyHtml,
      scriptHtml,
    }),
  };
}

function main() {
  ensureDir(TOOLS_DIR);
  copyEngineToLanding();

  const dot4CombText = loadSample("dot4_comb.sta.rpt");
  const dot4Pipe1Text = loadSample("dot4_pipe1.sta.rpt");
  const dot4Pipe2Text = loadSample("dot4_pipe2.sta.rpt");
  const dot8CombText = loadSample("dot8_comb.sta.rpt");
  const dot8Pipe1Text = loadSample("dot8_pipe1.sta.rpt");
  const vivadoSpiText = loadSample("vivado_artix7_spi.rpt");
  const openstaText = loadSample("opensta_sky130_picorv32.rpt");
  const axisVcdText = loadSample("axi_stream_handshake.vcd");
  const cdcVcdText = loadSample("cdc_async_fifo.vcd");
  const sdcText = loadSample("timing.sdc");

  const rDot4Comb = parseTimingReport(dot4CombText, { fileName: "dot4_comb.sta.rpt" });
  const rDot4Pipe1 = parseTimingReport(dot4Pipe1Text, { fileName: "dot4_pipe1.sta.rpt" });
  const rDot4Pipe2 = parseTimingReport(dot4Pipe2Text, { fileName: "dot4_pipe2.sta.rpt" });
  const rDot8Comb = parseTimingReport(dot8CombText, { fileName: "dot8_comb.sta.rpt" });
  const rDot8Pipe1 = parseTimingReport(dot8Pipe1Text, { fileName: "dot8_pipe1.sta.rpt" });

  const pages = [
    buildQuartusCasePage({
      slug: "quartus-dot4-comb-timing",
      report: rDot4Comb,
      baseReport: null,
      tag: "Quartus Real Case",
      title: "Quartus dot4_comb Timing Violation Breakdown (-2.644 ns)",
      subtitle: "Real EP4CE6F17C8 combinational 4-lane MAC failing 100 MHz sign-off at 79.09 MHz with 13.002 ns critical data delay.",
    }),
    buildQuartusCasePage({
      slug: "quartus-dot4-pipe1-timing",
      report: rDot4Pipe1,
      baseReport: rDot4Comb,
      tag: "Quartus Real Case",
      title: "Quartus dot4_pipe1 Timing Closure (+2.012 ns / 125.19 MHz)",
      subtitle: "Adding 1 pipeline stage after multiplier products closes 100 MHz timing with +46.10 MHz Fmax gain over dot4_comb.",
    }),
    buildQuartusCasePage({
      slug: "quartus-dot4-pipe2-timing",
      report: rDot4Pipe2,
      baseReport: rDot4Comb,
      tag: "Quartus Real Case",
      title: "Quartus dot4_pipe2 2-Stage Pipeline Analysis (106.18 MHz)",
      subtitle: "Real 2-stage pipeline closure study showing how I/O pin routing (y[12]~reg0 -> y[12], 4.822 ns) dominates after core logic is balanced.",
    }),
    buildQuartusCasePage({
      slug: "quartus-dot8-comb-timing",
      report: rDot8Comb,
      baseReport: null,
      tag: "Quartus Real Case",
      title: "Quartus dot8_comb 8-Lane MAC Violation (-3.710 ns / 72.94 MHz)",
      subtitle: "Real 8-lane combinational dot-product timing failure on Cyclone IV E with -49.973 ns TNS and 13.634 ns critical path.",
    }),
    buildQuartusCasePage({
      slug: "quartus-dot8-pipe1-timing",
      report: rDot8Pipe1,
      baseReport: rDot8Comb,
      tag: "Quartus Real Case",
      title: "Quartus dot8_pipe1 8-Lane Pipelined Closure (103.97 MHz)",
      subtitle: "1-stage pipelining cuts 8-lane MAC critical path delay by 4.120 ns and restores positive +0.382 ns WNS at 100 MHz.",
    }),
    buildInteractiveStaPage({
      slug: "vivado-timing-analyzer",
      tag: "Vivado Parser",
      title: "Vivado report_timing_summary & Critical-Path Waterfall Analyzer",
      lead: "Parse AMD/Xilinx Vivado WNS/TNS/WHS summaries, LUT/CARRY4 logic vs routing breakdowns, fanout hotspots, and stage waterfalls offline.",
      defaultSampleText: vivadoSpiText,
      vendorHint: "Vivado",
    }),
    buildInteractiveStaPage({
      slug: "opensta-timing-analyzer",
      tag: "OpenSTA / PrimeTime",
      title: "OpenSTA & PrimeTime report_timing Browser Analyzer",
      lead: "Inspect OpenLane, Sky130, and Synopsys PrimeTime Startpoint/Endpoint timing paths, cell delays, and clock uncertainty locally.",
      defaultSampleText: openstaText,
      vendorHint: "OpenSTA / PrimeTime",
    }),
    buildVcdToolPage(axisVcdText, cdcVcdText),
    buildSdcToolPage(sdcText),
    buildDiffToolPage(dot4CombText, dot4Pipe1Text),
    buildSlackCalcPage(),
    buildPipelineGuidePage([rDot4Comb, rDot4Pipe1, rDot4Pipe2, rDot8Comb, rDot8Pipe1]),
  ];

  for (const p of pages) {
    fs.writeFileSync(path.join(TOOLS_DIR, `${p.slug}.html`), p.html, "utf8");
  }

  // Generate sitemap.xml (13 URLs: index + 12 tools)
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    `${SITE_ORIGIN}/`,
    ...pages.map((p) => `${SITE_ORIGIN}/tools/${p.slug}.html`),
  ];
  const sitemap =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls
      .map((u, idx) => `  <url>\n    <loc>${u}</loc>\n    <lastmod>${today}</lastmod>\n    <priority>${idx === 0 ? "1.0" : "0.8"}</priority>\n  </url>`)
      .join("\n") +
    `\n</urlset>\n`;
  fs.writeFileSync(path.join(LANDING_DIR, "sitemap.xml"), sitemap, "utf8");

  // Inject directory into landing/index.html
  const indexPath = path.join(LANDING_DIR, "index.html");
  const indexHtml = fs.readFileSync(indexPath, "utf8");
  const dirMarkup =
    `<!-- TOOLS_DIR_START -->\n        <div class="tools-dir">\n` +
    pages
      .map(
        (p) =>
          `          <a class="tool-card" href="./tools/${p.slug}.html">\n` +
          `            <div class="tool-card-tag">${esc(p.tag)}</div>\n` +
          `            <div class="tool-card-title">${esc(p.title)}</div>\n` +
          `            <div class="tool-card-meta">${esc(p.meta)}</div>\n` +
          `          </a>`
      )
      .join("\n") +
    `\n        </div>\n        <!-- TOOLS_DIR_END -->`;

  const updated = indexHtml.replace(/<!-- TOOLS_DIR_START -->[\s\S]*?<!-- TOOLS_DIR_END -->/, dirMarkup);
  fs.writeFileSync(indexPath, updated, "utf8");

  console.log(`Built ${pages.length} pSEO pages in landing/tools/, landing/sitemap.xml (${urls.length} URLs), and updated landing/index.html.`);
}

main();
