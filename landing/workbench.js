import { parseTimingReport } from "./engine/sta_parser.js";
import { parseVcd, getVcdSnapshotAt, renderVcdSvg } from "./engine/vcd_parser.js";
import { lintSdc } from "./engine/sdc_lint.js";
import { diffReports, exportCriticalPathSvg, exportJsonSummary, exportSarif } from "./engine/analyzer.js";
import { samples } from "./workbench_samples.js";

const el = (name) => document.getElementById(`workbench-${name}`);
const buttons = [...document.querySelectorAll("#closure button[data-sample]")];
const fileInput = el("file");
const dropZone = el("drop");
const status = el("status");
const chart = el("chart");
const cursor = el("cursor");
const radix = el("radix");
const sarifJson = el("json");
const copyStatus = el("copy-status");
const resultPanels = ["metrics", "note", "vcd", "chart", "snapshot", "lint", "sarif"].map(el);
const maxSignals = 24;
let selection = 0;
let waveform;

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function show(name, text) {
  el(name).textContent = text;
  el(name).hidden = false;
}

function showMetrics(items) {
  const metrics = el("metrics");
  metrics.replaceChildren(...items.map(([label, value, tone = ""]) => {
    const card = element("div", "", "kpi");
    card.append(element("div", label, "kpi-l"), element("div", value, `kpi-v ${tone}`));
    return card;
  }));
  metrics.hidden = false;
}

function measure(value, unit, digits = 3, signed = false) {
  if (!Number.isFinite(value)) return "—";
  return `${signed && value > 0 ? "+" : ""}${value.toFixed(digits)} ${unit}`;
}

function showSarif(sarif) {
  const count = sarif.runs[0].results.length;
  el("finding-count").textContent = `(${count} ${count === 1 ? "finding" : "findings"})`;
  sarifJson.value = JSON.stringify(sarif, null, 2);
  el("sarif").hidden = false;
}

function renderTiming(report, baseline) {
  const { summary, worstSetupPath } = exportJsonSummary(report);
  const { wns, tns, whs, fmaxMhz } = summary;
  const criticalPath = report.criticalPath ?? report.paths[0];
  if (!report.paths.length && [wns, whs, fmaxMhz].every((value) => value === null)) {
    throw new Error("No timing paths, slack, or Fmax were detected in this report.");
  }
  showMetrics([
    ["Status", summary.status, summary.status === "VIOLATED" ? "neg" : summary.status === "MET" ? "pos" : ""],
    ["Fmax", measure(fmaxMhz, "MHz", 2), "gold"],
    ["Setup WNS", measure(wns, "ns", 3, true), wns < 0 ? "neg" : ""],
    ["Setup TNS", measure(tns, "ns")],
    ["Hold WHS", measure(whs, "ns", 3, true)],
    ["Critical delay", measure((worstSetupPath ?? criticalPath)?.dataDelay, "ns")],
  ]);
  const notes = [report.vendorLabel, report.designName];
  if (baseline) {
    const diff = diffReports(baseline, report);
    notes.push(`vs ${diff.baseDesign}: ΔFmax ${measure(diff.deltaFmaxMhz, "MHz", 2, true)}, ΔWNS ${measure(diff.deltaWns, "ns", 3, true)}`);
  }
  if (criticalPath) {
    chart.innerHTML = exportCriticalPathSvg(report, { pathType: worstSetupPath ? "setup" : criticalPath.type });
    chart.hidden = false;
  } else {
    notes.push("No timing paths available for the waterfall.");
  }
  show("note", notes.join(" · "));
  showSarif(exportSarif(report));
}

function renderWaveform() {
  const time = Number(cursor.value);
  show("time", `${time} ticks · ${waveform.timescale}/tick`);
  chart.innerHTML = renderVcdSvg(waveform, { width: 880, radix: radix.value, cursorTime: time });
  const values = getVcdSnapshotAt(waveform, time, radix.value);
  el("snapshot").replaceChildren(...values.map(({ fullPath, formatted }) =>
    element("div", `${fullPath}: ${formatted}`, "vcd-pill")));
}

function renderVcd(text) {
  const parsed = parseVcd(text);
  if (!parsed.signals.length) throw new Error("No VCD signal declarations were found.");
  const count = parsed.signals.length;
  waveform = { ...parsed, signals: parsed.signals.slice(0, maxSignals) };
  showMetrics([["Signals", count], ["Timescale", parsed.timescale], ["Time range", `${parsed.startTime}–${parsed.endTime} ticks`]]);
  if (count > maxSignals) show("note", `Showing the first ${maxSignals} signals.`);
  cursor.min = parsed.startTime;
  cursor.max = parsed.endTime;
  cursor.value = Math.round(parsed.startTime + (parsed.endTime - parsed.startTime) * 0.35);
  renderWaveform();
  for (const name of ["vcd", "chart", "snapshot"]) el(name).hidden = false;
}

function renderConstraints(text, fileName) {
  const result = lintSdc(text, { fileName });
  const { status, clockCount, errors, warnings, infos } = result.summary;
  showMetrics([["Status", status], ["Statements", result.statementCount], ["Clocks", clockCount],
    ["Errors", errors], ["Warnings", warnings], ["Info", infos]]);
  const rows = result.diagnostics.map(({ severity, code, line, message, recommendation }) => {
    const row = document.createElement("tr");
    row.append(...[severity, code, line, message, recommendation].map((value) => element("td", value)));
    return row;
  });
  el("lint").querySelector("tbody").replaceChildren(...rows);
  el("lint").hidden = rows.length === 0;
  if (!rows.length) show("note", "No constraint lint findings.");
  showSarif(exportSarif(null, result));
}

async function loadSample(name) {
  const bytes = Uint8Array.from(atob(samples[name]), (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

async function analyze(name, read, button) {
  const request = ++selection;
  for (const sample of buttons) {
    sample.classList.toggle("active", sample === button);
    sample.setAttribute("aria-pressed", String(sample === button));
  }
  for (const panel of resultPanels) panel.hidden = true;
  waveform = undefined;
  sarifJson.value = "";
  copyStatus.textContent = "";
  status.className = "workbench-status";
  status.textContent = `Reading ${name}…`;

  try {
    const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
    if (![".rpt", ".vcd", ".sdc", ".xdc"].includes(ext)) {
      throw new Error("Choose a .sta.rpt, .rpt, .vcd, .sdc, or .xdc file.");
    }
    const baseName = button?.dataset.baseline;
    const [text, baseText] = await Promise.all([read(), baseName && loadSample(baseName)]);
    if (request !== selection) return;
    if (!text.trim()) throw new Error("The file is empty.");
    switch (ext) {
      case ".vcd": renderVcd(text); break;
      case ".sdc":
      case ".xdc": renderConstraints(text, name); break;
      case ".rpt": {
        const baseline = baseName ? parseTimingReport(baseText, { fileName: baseName }) : null;
        renderTiming(parseTimingReport(text, { fileName: name }), baseline);
        break;
      }
    }
    status.textContent = name;
  } catch (error) {
    if (request !== selection) return;
    for (const panel of resultPanels) panel.hidden = true;
    status.classList.add("neg");
    status.textContent = `${name} — ${error.message}`;
  }
}

function openFile(file) {
  if (file) analyze(file.name, () => file.text());
}

fileInput.addEventListener("change", () => {
  openFile(fileInput.files[0]);
  fileInput.value = "";
});
dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  dropZone.classList.add("dragging");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragging"));
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("dragging");
  openFile(event.dataTransfer.files[0]);
});

for (const button of buttons) {
  const name = button.dataset.sample;
  button.addEventListener("click", () => analyze(name, () => loadSample(name), button));
}
cursor.addEventListener("input", renderWaveform);
radix.addEventListener("change", renderWaveform);

el("copy").addEventListener("click", async () => {
  const request = selection;
  try {
    await navigator.clipboard.writeText(sarifJson.value);
    if (request === selection) copyStatus.textContent = "Copied SARIF JSON.";
  } catch {
    if (request !== selection) return;
    sarifJson.select();
    copyStatus.textContent = "Clipboard access is unavailable. Copy the selected JSON.";
  }
});

buttons[0].click();
