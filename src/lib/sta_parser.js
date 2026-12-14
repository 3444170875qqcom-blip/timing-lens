/**
 * TimingLens v0.5.0 — Zero-Dependency Static Timing Analysis (STA) Parser
 * Supports:
 *   - Intel / Altera Quartus TimeQuest (.sta.rpt)
 *   - AMD / Xilinx Vivado (report_timing_summary / report_timing)
 *   - OpenSTA / Synopsys PrimeTime (report_timing)
 *   - nextpnr (iCE40, ECP5, Gowin, and Himbaechel)
 *
 * 100% local pure ESM, works in Node.js, Browser, VS Code Webview, and MCP.
 */

import { diagnoseBottlenecks } from "./analyzer.js";

const NEXT_PNR_TIMING = /^[ \t]*(?:Info|Warning|Error):[ \t]*(?:Max frequency for clock |Max delay .+?\s*->|Critical path report for (?:clock |cross-domain path ))/im;

function toNum(val) {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/ns|MHz|%/gi, "").trim();
  if (!cleaned || /^n\/a$/i.test(cleaned) || cleaned === "--" || cleaned === "-") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function round3(n) {
  return n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 1000) / 1000;
}

function round2(n) {
  return n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
}

function timingStatus(wns, whs) {
  if (wns < 0 || whs < 0) return "VIOLATED";
  return wns === null && whs === null ? "UNKNOWN" : "MET";
}

/**
 * Detect vendor format from timing report text.
 * @param {string} text
 * @returns {'quartus' | 'vivado' | 'opensta' | 'nextpnr'}
 */
export function detectTimingFormat(text) {
  const str = String(text ?? "");
  const sample = str.slice(0, 12000);
  if (/TimeQuest Timing Analyzer|Quartus (?:II|Prime)|Slow \d+mV \d+C Model/i.test(sample)) {
    return "quartus";
  }
  if (/Vivado v\.|Design Timing Summary|Clock Pessimism Removal|SLICE_X\d+Y\d+|report_timing_summary/i.test(sample)) {
    return "vivado";
  }
  if (/\bnextpnr-(?:ice40|ecp5|gowin|himbaechel)\b/i.test(sample) || NEXT_PNR_TIMING.test(str)) {
    return "nextpnr";
  }
  if (/Startpoint:|data arrival time|data required time|OpenSTA|PrimeTime/i.test(sample)) {
    return "opensta";
  }
  // Fallback heuristics
  if (/^\+[-+]+\+\r?\n;[^;]+;/m.test(sample)) return "quartus";
  if (/WNS\(ns\)\s+TNS\(ns\)/i.test(sample)) return "vivado";
  return "opensta";
}

/**
 * Parse Quartus ASCII box tables into `{ title, headers, rows }[]`.
 */
function extractQuartusTables(text) {
  const lines = String(text || "").split(/\r?\n/);
  const tables = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (/^\+[-+]+\+$/.test(line) && i + 2 < lines.length) {
      const titleLine = lines[i + 1].trim();
      const sepLine = lines[i + 2].trim();
      if (titleLine.startsWith(";") && titleLine.endsWith(";") && /^\+[-+]+\+$/.test(sepLine)) {
        const title = titleLine.slice(1, -1).trim();
        let j = i + 3;
        const rawRows = [];
        const rowLines = [];
        let headers = null;
        let sawHeaderSep = false;

        while (j < lines.length) {
          const cur = lines[j].trim();
          if (cur.startsWith(";") && cur.endsWith(";")) {
            const cells = cur
              .slice(1, -1)
              .split(";")
              .map((c) => c.trim());
            rawRows.push(cells);
            rowLines.push(j + 1);
            j++;
          } else if (/^\+[-+]+\+$/.test(cur)) {
            if (!sawHeaderSep && rawRows.length === 1) {
              // Could be header separator or bottom border of a 1-row key/value table
              const nextLine = j + 1 < lines.length ? lines[j + 1].trim() : "";
              if (nextLine.startsWith(";") && nextLine.endsWith(";")) {
                headers = rawRows.pop();
                rowLines.pop();
                sawHeaderSep = true;
                j++;
                continue;
              }
            }
            j++;
            break;
          } else {
            break;
          }
        }
        tables.push({ title, headers, rows: rawRows, rowLines });
        i = j;
        continue;
      }
    }
    i++;
  }
  return tables;
}

function getOrCreateCorner(map, name) {
  if (!map.has(name)) {
    map.set(name, {
      name,
      fmaxMhz: null,
      restrictedFmaxMhz: null,
      wns: null,
      tns: null,
      whs: null,
      ths: null,
      mpwSlack: null,
      clockMetrics: [],
    });
  }
  return map.get(name);
}

function parseQuartus(text, opts = {}) {
  const tables = extractQuartusTables(text);
  let toolVersion = null;
  let designName = opts.fileName ? opts.fileName.replace(/\.sta\.rpt$|\.rpt$/i, "") : "unknown";
  let device = null;
  let deviceFamily = null;
  const clocks = [];
  const cornerMap = new Map();
  const paths = [];
  const unconstrainedPaths = {
    illegalClocks: 0,
    unconstrainedClocks: 0,
    unconstrainedInputPorts: 0,
    unconstrainedInputPortPaths: 0,
    unconstrainedOutputPorts: 0,
    unconstrainedOutputPortPaths: 0,
    total: 0,
  };
  let multicornerWns = null;
  let multicornerTns = null;
  let multicornerWhs = null;
  let multicornerThs = null;

  // Header fallback from lines 1-3
  const headerLines = String(text || "").split(/\r?\n/).slice(0, 6);
  for (const hl of headerLines) {
    const mDes = hl.match(/TimeQuest Timing Analyzer report for\s+(.+)/i);
    if (mDes) designName = mDes[1].trim();
    const mVer = hl.match(/Quartus\s+(?:II|Prime).*Version\s+(.+)/i);
    if (mVer) toolVersion = hl.trim();
  }

  for (const tbl of tables) {
    const t = tbl.title;

    if (t === "TimeQuest Timing Analyzer Summary") {
      for (const row of tbl.rows) {
        if (row.length < 2) continue;
        const k = row[0].toLowerCase();
        const v = row[1];
        if (k.includes("quartus") && k.includes("version")) toolVersion = `Quartus ${v}`;
        if (k === "revision name") designName = v;
        if (k === "device name") device = v;
        if (k === "device family") deviceFamily = v;
      }
      continue;
    }

    if (t === "Clocks") {
      for (const row of tbl.rows) {
        if (row.length < 6) continue;
        const name = row[0];
        const periodNs = toNum(row[2]);
        const freqMhz = toNum(row[3]);
        const rise = toNum(row[4]);
        const fall = toNum(row[5]);
        if (name && periodNs !== null) {
          clocks.push({
            name,
            type: row[1] || "Base",
            periodNs,
            freqMhz: freqMhz ?? round2(1000 / periodNs),
            rise: rise ?? 0,
            fall: fall ?? round3(periodNs / 2),
          });
        }
      }
      continue;
    }

    const fmaxMatch = t.match(/^(.+?)\s+Model\s+Fmax\s+Summary$/i);
    if (fmaxMatch) {
      const corner = getOrCreateCorner(cornerMap, `${fmaxMatch[1]} Model`);
      for (const row of tbl.rows) {
        if (row.length < 3) continue;
        const fmax = toNum(row[0]);
        const rfmax = toNum(row[1]);
        const clk = row[2];
        if (fmax !== null) {
          corner.clockMetrics.push({ clock: clk, fmaxMhz: fmax, restrictedFmaxMhz: rfmax ?? fmax });
          if (corner.fmaxMhz === null || fmax < corner.fmaxMhz) corner.fmaxMhz = fmax;
          if (rfmax !== null && (corner.restrictedFmaxMhz === null || rfmax < corner.restrictedFmaxMhz)) {
            corner.restrictedFmaxMhz = rfmax;
          }
        }
      }
      continue;
    }

    const setupSumMatch = t.match(/^(.+?)\s+Model\s+Setup\s+Summary$/i);
    if (setupSumMatch) {
      const corner = getOrCreateCorner(cornerMap, `${setupSumMatch[1]} Model`);
      let tnsAcc = 0;
      let hasTns = false;
      for (const row of tbl.rows) {
        if (row.length < 3) continue;
        const sl = toNum(row[1]);
        const tns = toNum(row[2]);
        if (sl !== null && (corner.wns === null || sl < corner.wns)) corner.wns = sl;
        if (tns !== null) {
          tnsAcc += tns;
          hasTns = true;
        }
      }
      if (hasTns) corner.tns = round3(tnsAcc);
      continue;
    }

    const holdSumMatch = t.match(/^(.+?)\s+Model\s+Hold\s+Summary$/i);
    if (holdSumMatch) {
      const corner = getOrCreateCorner(cornerMap, `${holdSumMatch[1]} Model`);
      let thsAcc = 0;
      let hasThs = false;
      for (const row of tbl.rows) {
        if (row.length < 3) continue;
        const sl = toNum(row[1]);
        const ths = toNum(row[2]);
        if (sl !== null && (corner.whs === null || sl < corner.whs)) corner.whs = sl;
        if (ths !== null) {
          thsAcc += ths;
          hasThs = true;
        }
      }
      if (hasThs) corner.ths = round3(thsAcc);
      continue;
    }

    const mpwSumMatch = t.match(/^(.+?)\s+Model\s+Minimum Pulse Width\s+Summary$/i);
    if (mpwSumMatch) {
      const corner = getOrCreateCorner(cornerMap, `${mpwSumMatch[1]} Model`);
      for (const row of tbl.rows) {
        if (row.length < 2) continue;
        const sl = toNum(row[1]);
        if (sl !== null && (corner.mpwSlack === null || sl < corner.mpwSlack)) corner.mpwSlack = sl;
      }
      continue;
    }

    const pathMatch = t.match(/^(.+?)\s+Model\s+(Setup|Hold):\s*'([^']+)'$/i);
    if (pathMatch) {
      const cornerName = `${pathMatch[1]} Model`;
      const type = pathMatch[2].toLowerCase();
      getOrCreateCorner(cornerMap, cornerName);
      for (const [index, row] of tbl.rows.entries()) {
        if (row.length < 8) continue;
        const slack = toNum(row[0]);
        if (slack === null) continue;
        const dataDelay = toNum(row[7]);
        const clockSkew = toNum(row[6]);
        const relationship = toNum(row[5]);
        paths.push({
          type,
          line: tbl.rowLines[index],
          corner: cornerName,
          slack,
          from: row[1],
          to: row[2],
          launchClock: row[3],
          latchClock: row[4],
          relationship,
          clockSkew,
          dataDelay,
          logicDelay: null,
          routeDelay: null,
          logicPct: null,
          routePct: null,
          levels: null,
          stages: [],
        });
      }
      continue;
    }

    if (t === "Multicorner Timing Analysis Summary") {
      for (const row of tbl.rows) {
        if (row.length < 3) continue;
        const label = row[0].toLowerCase();
        if (label === "worst-case slack") {
          multicornerWns = toNum(row[1]);
          multicornerWhs = toNum(row[2]);
        } else if (label === "design-wide tns") {
          multicornerTns = toNum(row[1]);
          multicornerThs = toNum(row[2]);
        }
      }
      continue;
    }

    if (t === "Unconstrained Paths") {
      for (const row of tbl.rows) {
        if (row.length < 3) continue;
        const prop = row[0].toLowerCase();
        const setupCnt = toNum(row[1]) ?? 0;
        const holdCnt = toNum(row[2]) ?? 0;
        const maxCnt = Math.max(setupCnt, holdCnt);
        if (prop.includes("illegal clocks")) unconstrainedPaths.illegalClocks = maxCnt;
        else if (prop.includes("unconstrained clocks")) unconstrainedPaths.unconstrainedClocks = maxCnt;
        else if (prop.includes("unconstrained input port paths")) unconstrainedPaths.unconstrainedInputPortPaths = maxCnt;
        else if (prop.includes("unconstrained input ports")) unconstrainedPaths.unconstrainedInputPorts = maxCnt;
        else if (prop.includes("unconstrained output port paths")) unconstrainedPaths.unconstrainedOutputPortPaths = maxCnt;
        else if (prop.includes("unconstrained output ports")) unconstrainedPaths.unconstrainedOutputPorts = maxCnt;
      }
      unconstrainedPaths.total =
        unconstrainedPaths.illegalClocks +
        unconstrainedPaths.unconstrainedClocks +
        unconstrainedPaths.unconstrainedInputPorts +
        unconstrainedPaths.unconstrainedOutputPorts;
    }
  }

  const corners = Array.from(cornerMap.values());
  const wnsVals = corners.map((c) => c.wns).filter((v) => v !== null);
  const whsVals = corners.map((c) => c.whs).filter((v) => v !== null);
  const fmaxVals = corners.map((c) => c.fmaxMhz).filter((v) => v !== null);
  const rfmaxVals = corners.map((c) => c.restrictedFmaxMhz).filter((v) => v !== null);

  const wns = multicornerWns ?? (wnsVals.length ? Math.min(...wnsVals) : null);
  const tns = multicornerTns ?? corners.reduce((acc, c) => (c.tns !== null && c.tns < acc ? c.tns : acc), 0);
  const whs = multicornerWhs ?? (whsVals.length ? Math.min(...whsVals) : null);
  const ths = multicornerThs ?? corners.reduce((acc, c) => (c.ths !== null && c.ths < acc ? c.ths : acc), 0);
  const fmaxMhz = fmaxVals.length ? Math.min(...fmaxVals) : null;
  const restrictedFmaxMhz = rfmaxVals.length ? Math.min(...rfmaxVals) : fmaxMhz;

  // Count unique failing setup endpoints in worst corner (usually Slow 1200mV 85C Model)
  const worstCorner = corners.find((c) => c.wns === wns)?.name || corners[0]?.name || null;
  const failingEndpointSet = new Set(
    paths
      .filter((p) => p.type === "setup" && (!worstCorner || p.corner === worstCorner) && p.slack < 0)
      .map((p) => p.to)
  );
  const failingEndpoints = failingEndpointSet.size;
  const status = timingStatus(wns, whs);

  return {
    vendor: "quartus",
    vendorLabel: "Intel / Altera Quartus TimeQuest",
    toolVersion: toolVersion || "Quartus TimeQuest",
    designName,
    device: device ? (deviceFamily ? `${device} (${deviceFamily})` : device) : deviceFamily || "Unknown",
    devicePart: device || "Unknown",
    deviceFamily: deviceFamily || null,
    corners,
    clocks,
    summary: {
      wns,
      tns: round3(tns),
      whs,
      ths: round3(ths),
      fmaxMhz,
      restrictedFmaxMhz,
      failingEndpoints,
      status,
    },
    paths,
    unconstrainedPaths,
  };
}

function parseVivado(text, opts = {}) {
  const str = String(text || "");
  const lines = str.split(/\r?\n/);

  const toolVersion = (str.match(/\|\s*Tool Version\s*:\s*(.+)/i)?.[1] || "Vivado").trim();
  const designName = (
    str.match(/\|\s*Design\s*:\s*(.+)/i)?.[1] ||
    (opts.fileName ? opts.fileName.replace(/\.rpt$/i, "") : "unknown")
  ).trim();
  const deviceRaw = (str.match(/\|\s*Device\s*:\s*(.+)/i)?.[1] || "Unknown").trim();
  const speedFile = (str.match(/\|\s*Speed File\s*:\s*(\S+)/i)?.[1] || "").trim();
  const device = speedFile ? `${deviceRaw}${speedFile}` : deviceRaw;

  let wns = null;
  let tns = null;
  let failingEndpoints = 0;
  let holdFailingEndpoints = null;
  let whs = null;
  let ths = null;

  // Parse Design Timing Summary row
  const dtsIdx = lines.findIndex((l) => /WNS\(ns\)\s+TNS\(ns\)/i.test(l));
  if (dtsIdx !== -1) {
    for (let k = dtsIdx + 1; k < Math.min(lines.length, dtsIdx + 8); k++) {
      const fields = lines[k].trim().split(/\s+/);
      if (fields.length < 6 || !fields.slice(0, 6).every((field) =>
        toNum(field) !== null || /^(?:n\/?a|--)$/i.test(field)
      )) continue;
      wns = toNum(fields[0]);
      tns = toNum(fields[1]);
      failingEndpoints = toNum(fields[2]) ?? 0;
      whs = toNum(fields[4]);
      ths = toNum(fields[5]);
      holdFailingEndpoints = fields.length >= 7 ? toNum(fields[6]) : null;
      break;
    }
  }

  // Parse Clock Summary
  const clocks = [];
  const clkIdx = lines.findIndex((l) => /^Clock\s+Waveform\(ns\)\s+Period\(ns\)\s+Frequency\(MHz\)/i.test(l.trim()));
  if (clkIdx !== -1) {
    for (let k = clkIdx + 2; k < lines.length; k++) {
      const ln = lines[k].trim();
      if (!ln || /^-{5,}/.test(ln)) {
        if (clocks.length > 0) break;
        continue;
      }
      const m = ln.match(/^(\S+)\s+\{([^}]+)\}\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/);
      if (m) {
        const edges = m[2].trim().split(/\s+/).map(toNum);
        clocks.push({
          name: m[1],
          type: "Base",
          periodNs: toNum(m[3]),
          freqMhz: toNum(m[4]),
          rise: edges[0] ?? 0,
          fall: edges[1] ?? round3(toNum(m[3]) / 2),
        });
      }
    }
  }

  // Parse detailed Slack (...) path blocks
  const paths = [];
  const starts = [];
  for (const [index, line] of lines.entries()) {
    const match = line.match(/^\s*Slack\s+\((?:MET|VIOLATED)\)\s*:\s*([+-]?\d+(?:\.\d+)?)\s*ns/i);
    if (match) starts.push({ index, slack: toNum(match[1]) });
  }

  for (let b = 0; b < starts.length; b++) {
    const startIdx = starts[b].index;
    const endIdx = starts[b + 1]?.index ?? lines.length;
    const chunkLines = lines.slice(startIdx, endIdx);
    const chunk = chunkLines.join("\n");

    const from = (chunk.match(/Source:\s+(\S+)/)?.[1] || "unknown").trim();
    const to = (chunk.match(/Destination:\s+(\S+)/)?.[1] || "unknown").trim();
    const pathGroup = (chunk.match(/Path Group:\s+(\S+)/)?.[1] || clocks[0]?.name || "clk").trim();
    const pathTypeRaw = (chunk.match(/Path Type:\s+(.+)/)?.[1] || "Setup").trim();
    const type = /hold|min/i.test(pathTypeRaw) ? "hold" : "setup";
    const corner = /fast/i.test(pathTypeRaw) ? "Fast Process Corner" : "Slow Process Corner";
    const relationship = toNum(chunk.match(/Requirement:\s+(-?\d+(?:\.\d+)?)ns/i)?.[1]);
    const clockSkew = toNum(chunk.match(/Clock Path Skew:\s+(-?\d+(?:\.\d+)?)ns/i)?.[1]);

    const dpdMatch = chunk.match(
      /Data Path Delay:\s+(\d+(?:\.\d+)?)ns\s+\(logic\s+(\d+(?:\.\d+)?)ns\s+\((\d+(?:\.\d+)?)%\)\s+route\s+(\d+(?:\.\d+)?)ns\s+\((\d+(?:\.\d+)?)%\)\)/i
    );
    const dataDelay = dpdMatch ? toNum(dpdMatch[1]) : toNum(chunk.match(/Data Path Delay:\s+(\d+(?:\.\d+)?)ns/i)?.[1]);
    const logicDelay = dpdMatch ? toNum(dpdMatch[2]) : null;
    const logicPct = dpdMatch ? toNum(dpdMatch[3]) : null;
    const routeDelay = dpdMatch ? toNum(dpdMatch[4]) : null;
    const routePct = dpdMatch ? toNum(dpdMatch[5]) : null;
    const levels = toNum(chunk.match(/Logic Levels:\s+(\d+)/i)?.[1]);

    // Skip the launch clock table when present and stop before the capture clock table.
    const stages = [];
    const header = chunkLines.findIndex((line) => /Location\s+Delay type\s+Incr\(ns\)/i.test(line));
    const separator = /^\s*-{5,}/;
    const clockEdge = /^\s*\(?clock\s+.+\s+(?:rise|fall) edge\)?/i;
    let dataStart = header < 0 ? 0 : header + 1;
    while (dataStart < chunkLines.length && separator.test(chunkLines[dataStart])) dataStart++;
    if (clockEdge.test(chunkLines[dataStart])) {
      const launchEnd = chunkLines.findIndex((line, index) => index > dataStart && separator.test(line));
      dataStart = launchEnd < 0 ? chunkLines.length : launchEnd + 1;
    }
    for (let li = dataStart; li < chunkLines.length; li++) {
      const cl = chunkLines[li];
      if (clockEdge.test(cl) || /^\s*(?:data )?(?:required|arrival) time\b/i.test(cl) || (stages.length && separator.test(cl))) break;

      // Single-line net stage: net (fo=9, routed) 1.148 6.708 net_name
      const netM = cl.match(/^\s*(?:(\S+)\s+)?net\s+\(fo=(\d+)(?:,[^)]*)?\)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(\S+)/);
      if (netM) {
        stages.push({
          kind: "net",
          location: netM[1] ?? "",
          cell: `net (fo=${netM[2]})`,
          fanout: Number(netM[2]),
          incrNs: toNum(netM[3]),
          pathNs: toNum(netM[4]),
          resource: netM[5],
        });
        continue;
      }
      // Single-line cell stage: SLICE_X19Y43 LUT6 (Prop_lut6_I2_O) 0.124 6.832 r resource
      const cellM = cl.match(/^\s*(\S+)\s+([A-Z0-9_]+)\s+\(([^)]+)\)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+[rf]\s+(\S+)/);
      if (cellM) {
        stages.push({
          kind: "cell",
          location: cellM[1],
          cell: cellM[2],
          delayType: cellM[3],
          fanout: null,
          incrNs: toNum(cellM[4]),
          pathNs: toNum(cellM[5]),
          resource: cellM[6],
        });
        continue;
      }
      // Two-line wrapped cell stage (e.g. CARRY4)
      const wrapM = cl.match(/^\s*(\S+)\s+([A-Z0-9_]+)\s+\(([^)]+)\)\s*$/);
      if (wrapM && li + 1 < chunkLines.length) {
        const nextM = chunkLines[li + 1].match(/^\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+[rf]\s+(\S+)/);
        if (nextM) {
          stages.push({
            kind: "cell",
            location: wrapM[1],
            cell: wrapM[2],
            delayType: wrapM[3],
            fanout: null,
            incrNs: toNum(nextM[1]),
            pathNs: toNum(nextM[2]),
            resource: nextM[3],
          });
          li++;
        }
      }
    }

    paths.push({
      type,
      line: startIdx + 1,
      corner,
      slack: starts[b].slack,
      from,
      to,
      launchClock: pathGroup,
      latchClock: pathGroup,
      relationship,
      clockSkew,
      dataDelay,
      logicDelay,
      routeDelay,
      logicPct,
      routePct,
      levels,
      stages,
    });
  }

  const setupPaths = paths.filter((p) => p.type === "setup");
  const holdPaths = paths.filter((p) => p.type === "hold");
  if (wns === null && setupPaths.length) wns = Math.min(...setupPaths.map((p) => p.slack));
  if (whs === null && holdPaths.length) whs = Math.min(...holdPaths.map((p) => p.slack));
  if (tns === null) tns = round3(setupPaths.filter((p) => p.slack < 0).reduce((a, p) => a + p.slack, 0));
  if (ths === null) ths = round3(holdPaths.filter((p) => p.slack < 0).reduce((a, p) => a + p.slack, 0));
  if (failingEndpoints === 0) failingEndpoints = setupPaths.filter((p) => p.slack < 0).length;
  if (holdFailingEndpoints === null) {
    const holdFails = holdPaths.filter((p) => p.slack < 0).length;
    holdFailingEndpoints = holdFails > 0 ? holdFails : (whs !== null && whs < 0 ? null : 0);
  }

  const primaryPeriod = setupPaths[0]?.relationship ?? clocks[0]?.periodNs ?? null;
  const fmaxMhz =
    primaryPeriod !== null && wns !== null && primaryPeriod - wns > 0
      ? round2(1000 / (primaryPeriod - wns))
      : null;

  const status = timingStatus(wns, whs);

  return {
    vendor: "vivado",
    vendorLabel: "AMD / Xilinx Vivado",
    toolVersion,
    designName,
    device,
    devicePart: deviceRaw,
    deviceFamily: null,
    corners: [
      {
        name: "Slow Process Corner",
        fmaxMhz,
        restrictedFmaxMhz: fmaxMhz,
        wns,
        tns,
        whs,
        ths,
        mpwSlack: null,
        clockMetrics: clocks.map((c) => ({ clock: c.name, fmaxMhz: c.freqMhz, restrictedFmaxMhz: c.freqMhz })),
      },
    ],
    clocks,
    summary: {
      wns,
      tns,
      whs,
      ths,
      fmaxMhz,
      restrictedFmaxMhz: fmaxMhz,
      failingEndpoints,
      setupFailingEndpoints: failingEndpoints,
      holdFailingEndpoints,
      status,
    },
    paths,
    unconstrainedPaths: { total: 0 },
  };
}

function parseOpenSTA(text, opts = {}) {
  const str = String(text || "");
  const toolVersion = (str.match(/#\s*((?:OpenSTA|PrimeTime)[^\r\n]*)/i)?.[1] || "OpenSTA / PrimeTime").trim();
  const designName = (
    str.match(/#\s*Design:\s*(\S+)/i)?.[1] ||
    (opts.fileName ? opts.fileName.replace(/\.rpt$/i, "") : "opensta_design")
  ).trim();
  const device = (str.match(/#\s*(?:Process|Corner|Library):\s*(.+)/i)?.[1] || "Standard Cell PDK").trim();

  const clocksMap = new Map();
  const clkComment = str.match(/#\s*Clock:\s*(\S+)\s*\(period\s*=\s*(\d+(?:\.\d+)?)\s*ns(?:,\s*(\d+(?:\.\d+)?)\s*MHz)?\)/i);
  if (clkComment) {
    const period = toNum(clkComment[2]);
    clocksMap.set(clkComment[1], {
      name: clkComment[1],
      type: "Base",
      periodNs: period,
      freqMhz: toNum(clkComment[3]) ?? (period ? round2(1000 / period) : null),
      rise: 0,
      fall: period ? round3(period / 2) : null,
    });
  }

  const paths = [];
  const startMatches = [];
  const lines = str.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const m = line.match(/^\s*Startpoint:\s+(\S+)/i);
    if (m) startMatches.push({ index, from: m[1] });
  }

  for (let i = 0; i < startMatches.length; i++) {
    const startIdx = startMatches[i].index;
    const endIdx = startMatches[i + 1]?.index ?? lines.length;
    const chunk = lines.slice(startIdx, endIdx).join("\n");

    const from = startMatches[i].from;
    const to = (chunk.match(/^Endpoint:\s+(\S+)/im)?.[1] || "unknown").trim();
    const pathGroup = (chunk.match(/^Path Group:\s+(\S+)/im)?.[1] || "clk").trim();
    const pathTypeRaw = (chunk.match(/^Path Type:\s+(\S+)/im)?.[1] || "max").trim().toLowerCase();
    const type = pathTypeRaw === "min" ? "hold" : "setup";

    const slackMatch = chunk.match(/^[ \t]*(-?\d+(?:\.\d+)?)[ \t]+slack[ \t]+\((MET|VIOLATED)\)/im);
    const slack = slackMatch ? toNum(slackMatch[1]) : null;
    const arrivalMatch = chunk.match(/^\s*(-?\d+(?:\.\d+)?)\s+data arrival time/im);
    const arrivalTime = arrivalMatch ? toNum(arrivalMatch[1]) : null;

    // Extract clock edges & network delays
    const clkEdgeMatches = [...chunk.matchAll(/^\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+clock\s+(\S+)\s+\(rise edge\)/gim)];
    let launchEdge = 0;
    let latchEdge = 0;
    if (clkEdgeMatches.length >= 2) {
      launchEdge = toNum(clkEdgeMatches[0][2]) ?? 0;
      latchEdge = toNum(clkEdgeMatches[1][2]) ?? 0;
    } else if (clkEdgeMatches.length === 1) {
      launchEdge = toNum(clkEdgeMatches[0][2]) ?? 0;
    }
    const relationship = type === "setup" ? round3(latchEdge - launchEdge) : 0;

    if (type === "setup" && relationship > 0 && !clocksMap.has(pathGroup)) {
      clocksMap.set(pathGroup, {
        name: pathGroup,
        type: "Base",
        periodNs: relationship,
        freqMhz: round2(1000 / relationship),
        rise: 0,
        fall: round3(relationship / 2),
      });
    }

    const netDelayMatches = [...chunk.matchAll(/^\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+clock network delay/gim)];
    const launchClkDelay = netDelayMatches[0] ? toNum(netDelayMatches[0][1]) : 0;
    const latchClkDelay = netDelayMatches[1] ? toNum(netDelayMatches[1][1]) : launchClkDelay;
    const clockSkew = round3(latchClkDelay - launchClkDelay);

    // Extract cell stages before "data arrival time"
    const arrivalIdx = chunk.search(/data arrival time/i);
    const dataSection = arrivalIdx > 0 ? chunk.slice(0, arrivalIdx) : chunk;
    const stages = [];
    let logicSum = 0;
    for (const line of dataSection.split(/\r?\n/)) {
      const stM = line.match(/^\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+([v^])\s+(\S+)\s+\(([^)]+)\)/);
      if (stM) {
        const incr = toNum(stM[1]);
        const pathNs = toNum(stM[2]);
        if (incr > 0) logicSum += incr;
        stages.push({
          kind: "cell",
          location: "",
          cell: stM[5],
          edge: stM[3],
          incrNs: incr,
          pathNs,
          resource: stM[4],
        });
      }
    }

    const dataDelay = arrivalTime !== null ? round3(arrivalTime - launchEdge - launchClkDelay) : round3(logicSum);
    const levels = Math.max(0, stages.filter((s) => s.incrNs > 0).length - 1);

    if (slack !== null) {
      paths.push({
        type,
        line: startIdx + chunk.slice(0, slackMatch.index).split("\n").length,
        corner: device,
        slack,
        from,
        to,
        launchClock: pathGroup,
        latchClock: pathGroup,
        relationship: relationship || clocksMap.get(pathGroup)?.periodNs || null,
        clockSkew,
        dataDelay,
        logicDelay: round3(logicSum),
        routeDelay: dataDelay !== null ? round3(Math.max(0, dataDelay - logicSum)) : null,
        logicPct: dataDelay && dataDelay > 0 ? round2((logicSum / dataDelay) * 100) : null,
        routePct: dataDelay && dataDelay > 0 ? round2((Math.max(0, dataDelay - logicSum) / dataDelay) * 100) : null,
        levels,
        stages,
      });
    }
  }

  const clocks = Array.from(clocksMap.values());
  const setupPaths = paths.filter((p) => p.type === "setup");
  const holdPaths = paths.filter((p) => p.type === "hold");
  const wns = setupPaths.length ? Math.min(...setupPaths.map((p) => p.slack)) : null;
  const whs = holdPaths.length ? Math.min(...holdPaths.map((p) => p.slack)) : null;
  const tns = round3(setupPaths.filter((p) => p.slack < 0).reduce((a, p) => a + p.slack, 0));
  const ths = round3(holdPaths.filter((p) => p.slack < 0).reduce((a, p) => a + p.slack, 0));
  const failingEndpoints = new Set(setupPaths.filter((p) => p.slack < 0).map((p) => p.to)).size;
  const holdFailingEndpoints = new Set(holdPaths.filter((p) => p.slack < 0).map((p) => p.to)).size;

  const primaryPeriod = setupPaths[0]?.relationship ?? clocks[0]?.periodNs ?? null;
  const fmaxMhz =
    primaryPeriod !== null && wns !== null && primaryPeriod - wns > 0
      ? round2(1000 / (primaryPeriod - wns))
      : null;

  const status = timingStatus(wns, whs);

  return {
    vendor: "opensta",
    vendorLabel: "OpenSTA / Synopsys PrimeTime",
    toolVersion,
    designName,
    device,
    devicePart: device,
    deviceFamily: null,
    corners: [
      {
        name: device,
        fmaxMhz,
        restrictedFmaxMhz: fmaxMhz,
        wns,
        tns,
        whs,
        ths,
        mpwSlack: null,
        clockMetrics: clocks.map((c) => ({ clock: c.name, fmaxMhz, restrictedFmaxMhz: fmaxMhz })),
      },
    ],
    clocks,
    summary: {
      wns,
      tns,
      whs,
      ths,
      fmaxMhz,
      restrictedFmaxMhz: fmaxMhz,
      failingEndpoints,
      setupFailingEndpoints: failingEndpoints,
      holdFailingEndpoints,
      status,
    },
    paths,
    unconstrainedPaths: { total: 0 },
  };
}

function parseNextpnr(text, opts) {
  const frequencies = new Map();
  const maxDelays = new Map();
  const reportedPaths = new Map();
  const lines = text.split(/\r?\n/);
  let currentPath = null;

  for (const [index, line] of lines.entries()) {
    const entry = line.match(/^\s*(?:Info|Warning|Error):\s*(.*)/i)?.[1];
    if (!entry) continue;
    const freq = entry.match(/^Max frequency for clock '(.+)':\s+(\d+(?:\.\d+)?)\s+MHz(?:\s+\((PASS|FAIL) at (\d+(?:\.\d+)?)\s+MHz\))?/i);
    if (freq) {
      // nextpnr prints estimates during placement and final timing after routing.
      const [, name, achieved, verdict, target] = freq;
      frequencies.set(name, {
        name,
        fmaxMhz: toNum(achieved),
        freqMhz: toNum(target),
        verdict: verdict?.toUpperCase(),
        line: index + 1,
      });
      currentPath = null;
      continue;
    }

    const delay = entry.match(/^Max delay\s+(.+?)\s*->\s*(.+):\s+(\d+(?:\.\d+)?)\s+ns\b/i);
    if (delay) {
      const [, from, to, ns] = delay;
      const endpoints = [from, to].map((domain) => domain.replace(/^'|'$/g, ""));
      maxDelays.set(endpoints.join(" -> "), { from: endpoints[0], to: endpoints[1], delayNs: toNum(ns), line: index + 1 });
      currentPath = null;
      continue;
    }

    const sameClock = entry.match(/^Critical path report for clock '(.+)' \((posedge|negedge) -> (posedge|negedge)\):/i);
    const crossDomain = entry.match(/^Critical path report for cross-domain path '(.+?)' -> '(.+)':/i);
    if (sameClock || crossDomain) {
      const domains = sameClock
        ? [`${sameClock[2]} ${sameClock[1]}`, `${sameClock[3]} ${sameClock[1]}`]
        : crossDomain.slice(1);
      currentPath = {
        type: sameClock ? "setup" : "cross-domain",
        clock: sameClock?.[1] ?? null,
        periodFraction: sameClock && sameClock[2] !== sameClock[3] ? 0.5 : 1,
        domains,
        line: index + 1,
        stages: [],
        logicDelay: null,
        routeDelay: null,
      };
      reportedPaths.set(sameClock ? currentPath.clock : domains.join(" -> "), currentPath);
      continue;
    }
    if (!currentPath) continue;
    const totals = entry.match(/^(\d+(?:\.\d+)?)\s+ns logic,\s*(\d+(?:\.\d+)?)\s+ns routing/i);
    if (totals) {
      currentPath.logicDelay = toNum(totals[1]);
      currentPath.routeDelay = toNum(totals[2]);
      currentPath = null;
      continue;
    }
    const stage = entry.match(/^(clk-to-q|logic|routing|setup|source)\s+([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s+(?:Source|Net|Sink)\s+(\S+)(?:\s+(.*))?/i);
    if (stage) {
      const [, delayType, incr, total, resource, location] = stage;
      const isRouting = delayType === "routing";
      currentPath.stages.push({
        kind: isRouting ? "net" : "cell",
        cell: delayType,
        delayType,
        location: location ?? "",
        resource,
        fanout: null,
        incrNs: toNum(incr),
        pathNs: toNum(total),
      });
    } else {
      const sink = entry.match(/^Sink\s+(\S+)/i);
      const last = currentPath.stages.at(-1);
      if (sink && last?.kind === "net") last.sink = sink[1];
    }
  }

  const corner = "Post-route";
  const clocks = Array.from(frequencies.values(), (measurement) => {
    const fraction = reportedPaths.get(measurement.name)?.periodFraction ?? 1;
    const { fmaxMhz, freqMhz } = measurement;
    const period = freqMhz > 0 ? 1000 / freqMhz : null;
    const achievedPeriod = fmaxMhz > 0 ? 1000 / fmaxMhz : null;
    return {
      ...measurement,
      type: "Base",
      periodNs: round3(period),
      rise: 0,
      fall: period === null ? null : round3(period / 2),
      wns: period === null || achievedPeriod === null ? null : round3(fraction * (period - achievedPeriod)),
    };
  });
  const clocksByName = new Map(clocks.map((clock) => [clock.name, clock]));
  const paths = Array.from(reportedPaths.values()).filter((path) => path.stages.length > 0).map((path) => {
    const { stages, domains, type, line } = path;
    const clock = clocksByName.get(path.clock);
    const last = stages.at(-1);
    const dataDelay = last.pathNs;
    const logicDelay = path.logicDelay ?? round3(stages.reduce((sum, stage) => sum + (stage.kind === "cell" ? stage.incrNs : 0), 0));
    const routeDelay = path.routeDelay ?? round3(stages.reduce((sum, stage) => sum + (stage.kind === "net" ? stage.incrNs : 0), 0));
    return {
      type, corner, line, stages, dataDelay, logicDelay, routeDelay,
      slack: clock?.wns ?? null,
      from: stages[0].resource,
      to: last.sink ?? last.resource,
      launchClock: domains[0].replace(/^(?:pos|neg)edge /, ""),
      latchClock: domains[1].replace(/^(?:pos|neg)edge /, ""),
      relationship: clock?.periodNs == null ? null : round3(clock.periodNs * path.periodFraction),
      clockSkew: null,
      logicPct: dataDelay > 0 ? round2(100 * logicDelay / dataDelay) : null,
      routePct: dataDelay > 0 ? round2(100 * routeDelay / dataDelay) : null,
      levels: stages.filter((stage) => stage.delayType === "logic").length,
    };
  });
  const constrainedClocks = clocks.filter((clock) => clock.wns !== null);
  const worstClock = constrainedClocks.reduce((worst, clock) => (!worst || clock.wns < worst.wns ? clock : worst), null);
  const wns = worstClock?.wns ?? null;
  const fmaxMhz = clocks.reduce((minimum, clock) => minimum === null ? clock.fmaxMhz : Math.min(minimum, clock.fmaxMhz), null);
  const status = clocks.some((clock) => clock.verdict === "FAIL") ? "VIOLATED" : timingStatus(wns, null);
  const summary = {
    wns, tns: null, whs: null, ths: null, fmaxMhz, restrictedFmaxMhz: fmaxMhz, status,
    failingEndpoints: new Set(paths.filter((path) => path.type === "setup" && path.slack < 0).map((path) => path.to)).size,
  };
  const criticalSetup = paths.filter((path) => path.type === "setup").reduce((worst, path) => {
    if (!worst) return path;
    if (path.slack !== null) return worst.slack === null || path.slack < worst.slack ? path : worst;
    return worst.slack === null && path.dataDelay > worst.dataDelay ? path : worst;
  }, null);
  const criticalPath = criticalSetup ?? paths.reduce((worst, path) => (!worst || path.dataDelay > worst.dataDelay ? path : worst), null);
  const toolVersion = text.match(/\bnextpnr-(?:ice40|ecp5|gowin|himbaechel)\b[^\r\n]*/i)?.[0] ?? "nextpnr";
  const report = {
    vendor: "nextpnr",
    vendorLabel: "nextpnr",
    tool: "nextpnr",
    toolVersion,
    designName: opts.fileName?.replace(/\.rpt$/i, "") ?? "nextpnr_design",
    device: "Unknown",
    devicePart: "Unknown",
    deviceFamily: null,
    corners: clocks.length ? [{ name: corner, ...summary, mpwSlack: null, clockMetrics: clocks.map((clock) => ({
      clock: clock.name, fmaxMhz: clock.fmaxMhz, restrictedFmaxMhz: clock.fmaxMhz,
    })) }] : [],
    clocks,
    paths,
    summary,
    unconstrainedPaths: { total: 0 },
    fmaxMHz: fmaxMhz,
    targetMHz: worstClock?.freqMhz ?? null,
    wnsNs: wns,
    status,
    criticalPath,
    stages: criticalPath?.stages ?? [],
    maxDelays: Array.from(maxDelays.values()),
  };
  return { ...report, diagnostics: diagnoseBottlenecks(report) };
}

/**
 * Parse any supported STA timing report into the unified TimingLens schema.
 * @param {string} text
 * @param {{ fileName?: string, sourcePath?: string, format?: 'quartus'|'vivado'|'opensta'|'nextpnr' }} [opts]
 */
export function parseTimingReport(text, opts = {}) {
  const str = String(text ?? "");
  const { format = detectTimingFormat(str), fileName, sourcePath = fileName } = opts ?? {};
  const parsers = { quartus: parseQuartus, vivado: parseVivado, opensta: parseOpenSTA, nextpnr: parseNextpnr };
  const parse = Object.hasOwn(parsers, format) ? parsers[format] : parseOpenSTA;
  const report = parse(str, { fileName: typeof fileName === "string" ? fileName : undefined });
  return { ...report, sourcePath };
}

export default {
  detectTimingFormat,
  parseTimingReport,
};
