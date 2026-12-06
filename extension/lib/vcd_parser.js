/**
 * TimingLens v0.5.0 — Zero-Dependency IEEE 1364 VCD Waveform Parser & SVG Renderer
 * Parses $date, $version, $timescale, hierarchical $scope/$upscope, $var, $dumpvars,
 * and #timestamp transitions; supports hex/bin/dec vector formatting, cursor queries,
 * and dark-blueprint SVG rendering.
 */

function escapeXml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Format a VCD signal value string (scalar '0'/'1'/'x'/'z' or binary '1010')
 * into hex, bin, or dec representation.
 */
export function formatVcdValue(raw, width = 1, radix = "hex") {
  if (raw === null || raw === undefined) return "x";
  const val = String(raw).toLowerCase();
  if (width <= 1) return val;

  const padded = val.padStart(width, val[0] === "x" || val[0] === "z" ? val[0] : "0");
  if (radix === "bin") return `0b${padded}`;
  if (/[xz]/.test(padded)) {
    // Mixed X/Z hex formatting per nibble
    if (radix === "dec") return "X";
    const padLen = Math.ceil(padded.length / 4) * 4;
    const p4 = padded.padStart(padLen, padded[0] === "x" || padded[0] === "z" ? padded[0] : "0");
    let hex = "";
    for (let i = 0; i < p4.length; i += 4) {
      const nib = p4.slice(i, i + 4);
      if (nib.includes("x")) hex += "X";
      else if (nib.includes("z")) hex += "Z";
      else hex += parseInt(nib, 2).toString(16).toUpperCase();
    }
    return `0x${hex}`;
  }

  try {
    const big = BigInt(`0b${padded}`);
    if (radix === "dec") return big.toString(10);
    const hexDigits = Math.max(1, Math.ceil(width / 4));
    return `0x${big.toString(16).toUpperCase().padStart(hexDigits, "0")}`;
  } catch {
    return padded;
  }
}

/**
 * Parse an IEEE 1364 Value Change Dump (VCD) text string.
 * @param {string} text
 */
export function parseVcd(text) {
  const src = String(text || "");
  let date = "";
  let version = "";
  let timescale = "1ns";
  const scopeStack = [];
  const signals = [];
  const idToSignals = new Map();
  const transitionsById = new Map();

  // Split header vs value change section at $enddefinitions $end
  const endDefMatch = src.match(/\$enddefinitions\s+\$end/i);
  const headerPart = endDefMatch ? src.slice(0, endDefMatch.index) : src;
  const bodyPart = endDefMatch ? src.slice(endDefMatch.index + endDefMatch[0].length) : "";

  // Parse header commands
  const cmdRegex = /\$(date|version|timescale|scope|upscope|var|comment)\b([\s\S]*?)\$end/gi;
  let m;
  while ((m = cmdRegex.exec(headerPart)) !== null) {
    const cmd = m[1].toLowerCase();
    const payload = m[2].trim();
    if (cmd === "date") {
      date = payload.replace(/\s+/g, " ");
    } else if (cmd === "version") {
      version = payload.replace(/\s+/g, " ");
    } else if (cmd === "timescale") {
      timescale = payload.replace(/\s+/g, "");
    } else if (cmd === "scope") {
      const parts = payload.split(/\s+/);
      const scopeName = parts[1] || parts[0] || "top";
      scopeStack.push(scopeName);
    } else if (cmd === "upscope") {
      scopeStack.pop();
    } else if (cmd === "var") {
      // $var <type> <size> <id> <reference> [bit_select] $end
      const parts = payload.split(/\s+/);
      if (parts.length >= 4) {
        const type = parts[0];
        const width = Number(parts[1]) || 1;
        const id = parts[2];
        const name = parts[3];
        const bitRange = parts[4] || "";
        const fullPath = scopeStack.length ? `${scopeStack.join(".")}.${name}` : name;
        const sig = {
          id,
          name,
          bitRange,
          fullPath,
          width,
          type,
          transitions: [],
        };
        signals.push(sig);
        if (!idToSignals.has(id)) idToSignals.set(id, []);
        idToSignals.get(id).push(sig);
        if (!transitionsById.has(id)) transitionsById.set(id, []);
      }
    }
  }

  // Parse body timestamps and value changes
  let currentTime = 0;
  let minTime = null;
  let maxTime = 0;
  const timestampsSet = new Set([0]);
  const lines = bodyPart.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("$dumpvars") || line.startsWith("$end") || line.startsWith("$comment") || line.startsWith("$dump")) {
      continue;
    }
    if (line.startsWith("#")) {
      const t = Number(line.slice(1).trim());
      if (Number.isFinite(t)) {
        currentTime = t;
        if (minTime === null || t < minTime) minTime = t;
        if (t > maxTime) maxTime = t;
        timestampsSet.add(t);
      }
      continue;
    }

    // Vector value change: b1010 !  or  r3.14 !
    if (/^[bBrR]/.test(line)) {
      const sp = line.search(/\s+/);
      if (sp > 1) {
        const val = line.slice(1, sp).trim();
        const id = line.slice(sp).trim();
        const arr = transitionsById.get(id);
        if (arr) {
          if (arr.length && arr[arr.length - 1].time === currentTime) {
            arr[arr.length - 1].value = val;
          } else {
            arr.push({ time: currentTime, value: val });
          }
          if (minTime === null) minTime = currentTime;
        }
      }
      continue;
    }

    // Scalar value change: 0! / 1! / x! / z!
    if (/^[01xXzZ]/.test(line) && line.length >= 2) {
      const val = line[0].toLowerCase();
      const id = line.slice(1).trim();
      const arr = transitionsById.get(id);
      if (arr) {
        if (arr.length && arr[arr.length - 1].time === currentTime) {
          arr[arr.length - 1].value = val;
        } else {
          arr.push({ time: currentTime, value: val });
        }
        if (minTime === null) minTime = currentTime;
      }
    }
  }

  // Attach shared transition arrays to each signal
  for (const sig of signals) {
    sig.transitions = transitionsById.get(sig.id) || [];
  }

  const timestamps = Array.from(timestampsSet).sort((a, b) => a - b);

  return {
    date,
    version,
    timescale,
    startTime: minTime ?? 0,
    endTime: maxTime,
    timestamps,
    signals,
  };
}

/**
 * Look up a signal's raw value at any timestamp (binary search).
 */
export function getSignalValueAt(signal, time) {
  const tr = signal?.transitions || [];
  if (!tr.length) return "x";
  let lo = 0;
  let hi = tr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tr[mid].time <= time) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? tr[ans].value : "x";
}

/**
 * Return formatted values for all signals at a specific cursor timestamp.
 */
export function getVcdSnapshotAt(vcd, time, radix = "hex") {
  return (vcd.signals || []).map((sig) => {
    const raw = getSignalValueAt(sig, time);
    return {
      name: sig.name,
      fullPath: sig.fullPath,
      width: sig.width,
      raw,
      formatted: formatVcdValue(raw, sig.width, radix),
    };
  });
}

/**
 * Render an interactive-ready dark blueprint SVG waveform for a parsed VCD object.
 */
export function renderVcdSvg(vcd, opts = {}) {
  const signals = (vcd.signals || []).slice(0, opts.maxSignals || 24);
  const width = opts.width || 900;
  const labelWidth = opts.labelWidth || 190;
  const rowHeight = opts.rowHeight || 36;
  const headerHeight = 32;
  const padRight = 22;
  const padBottom = 18;
  const radix = opts.radix || "hex";
  const cursorTime = opts.cursorTime ?? null;

  const tStart = opts.startTime ?? vcd.startTime ?? 0;
  const tEnd = Math.max(tStart + 1, opts.endTime ?? vcd.endTime ?? 100);
  const waveWidth = Math.max(200, width - labelWidth - padRight);
  const totalHeight = headerHeight + signals.length * rowHeight + padBottom;

  const xOf = (t) => labelWidth + ((Math.max(tStart, Math.min(tEnd, t)) - tStart) / (tEnd - tStart)) * waveWidth;

  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="${width}" height="${totalHeight}" style="background:#111315;font-family:'JetBrains Mono',Consolas,monospace;">`
  );

  // Header & vertical time grid
  parts.push(`<rect x="0" y="0" width="${width}" height="${headerHeight}" fill="#191d21"/>`);
  parts.push(`<line x1="0" y1="${headerHeight}" x2="${width}" y2="${headerHeight}" stroke="#2a3138" stroke-width="1"/>`);
  parts.push(`<line x1="${labelWidth}" y1="0" x2="${labelWidth}" y2="${totalHeight}" stroke="#2a3138" stroke-width="1"/>`);
  parts.push(
    `<text x="12" y="20" fill="#d49a3a" font-size="11" font-weight="700">SIGNAL (${escapeXml(vcd.timescale || "1ns")})</text>`
  );

  const tickCount = 10;
  for (let i = 0; i <= tickCount; i++) {
    const t = tStart + ((tEnd - tStart) * i) / tickCount;
    const x = xOf(t);
    parts.push(`<line x1="${x.toFixed(1)}" y1="${headerHeight}" x2="${x.toFixed(1)}" y2="${totalHeight - padBottom}" stroke="#1f252c" stroke-width="1"/>`);
    parts.push(`<text x="${(x + 2).toFixed(1)}" y="20" fill="#8c96a1" font-size="10">${Math.round(t)}</text>`);
  }

  // Render each signal track
  signals.forEach((sig, idx) => {
    const yTop = headerHeight + idx * rowHeight;
    const yHigh = yTop + 8;
    const yMid = yTop + rowHeight / 2;
    const yLow = yTop + rowHeight - 8;
    const bg = idx % 2 === 0 ? "#111315" : "#15181c";

    parts.push(`<rect x="0" y="${yTop}" width="${width}" height="${rowHeight}" fill="${bg}" opacity="0.85"/>`);
    parts.push(`<line x1="0" y1="${yTop + rowHeight}" x2="${width}" y2="${yTop + rowHeight}" stroke="#1d2228" stroke-width="1"/>`);

    const label = sig.width > 1 ? `${sig.name}[${sig.width - 1}:0]` : sig.name;
    const shortLabel = label.length > 22 ? `...${label.slice(-19)}` : label;
    parts.push(`<text x="12" y="${(yMid + 4).toFixed(1)}" fill="#dce3ea" font-size="11">${escapeXml(shortLabel)}</text>`);

    // Build visible segments
    const tr = sig.transitions || [];
    const segs = [];
    let prevVal = getSignalValueAt(sig, tStart);
    let segStart = tStart;

    for (const ev of tr) {
      if (ev.time <= tStart) {
        prevVal = ev.value;
        continue;
      }
      if (ev.time > tEnd) break;
      if (ev.time > segStart) {
        segs.push({ t0: segStart, t1: ev.time, val: prevVal });
      }
      prevVal = ev.value;
      segStart = ev.time;
    }
    if (segStart < tEnd) {
      segs.push({ t0: segStart, t1: tEnd, val: prevVal });
    }

    if (sig.width === 1) {
      let pathD = "";
      let lastY = null;
      const isClk = /clk/i.test(sig.name);
      const stroke = isClk ? "#d49a3a" : "#4fb37c";
      for (const s of segs) {
        const x0 = xOf(s.t0);
        const x1 = xOf(s.t1);
        const y = s.val === "1" ? yHigh : s.val === "0" ? yLow : yMid;
        if (s.val === "x" || s.val === "z") {
          const fill = s.val === "x" ? "#7a2e2e" : "#4a4f55";
          parts.push(`<rect x="${x0.toFixed(1)}" y="${yHigh}" width="${Math.max(1, x1 - x0).toFixed(1)}" height="${yLow - yHigh}" fill="${fill}" opacity="0.55"/>`);
        }
        if (lastY === null) {
          pathD += `M ${x0.toFixed(1)} ${y.toFixed(1)} L ${x1.toFixed(1)} ${y.toFixed(1)} `;
        } else {
          if (lastY !== y) pathD += `L ${x0.toFixed(1)} ${y.toFixed(1)} `;
          pathD += `L ${x1.toFixed(1)} ${y.toFixed(1)} `;
        }
        lastY = y;
      }
      if (pathD) {
        parts.push(`<path d="${pathD.trim()}" fill="none" stroke="${stroke}" stroke-width="1.8"/>`);
      }
    } else {
      // Multi-bit bus hexagonal ribbons
      for (const s of segs) {
        const x0 = xOf(s.t0);
        const x1 = xOf(s.t1);
        const w = x1 - x0;
        if (w < 1) continue;
        const slope = Math.min(4, w / 3);
        const hasXZ = /[xz]/i.test(String(s.val));
        const stroke = hasXZ ? "#d96b6b" : "#5da9e9";
        const fill = hasXZ ? "rgba(217,107,107,0.16)" : "rgba(93,169,233,0.12)";
        const poly = [
          `${x0.toFixed(1)},${yMid.toFixed(1)}`,
          `${(x0 + slope).toFixed(1)},${yHigh.toFixed(1)}`,
          `${(x1 - slope).toFixed(1)},${yHigh.toFixed(1)}`,
          `${x1.toFixed(1)},${yMid.toFixed(1)}`,
          `${(x1 - slope).toFixed(1)},${yLow.toFixed(1)}`,
          `${(x0 + slope).toFixed(1)},${yLow.toFixed(1)}`,
        ].join(" ");
        parts.push(`<polygon points="${poly}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`);
        const txt = formatVcdValue(s.val, sig.width, radix);
        if (w > txt.length * 6.8 + 8) {
          parts.push(
            `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${(yMid + 3.5).toFixed(1)}" text-anchor="middle" fill="#e6eaee" font-size="10.5">${escapeXml(txt)}</text>`
          );
        }
      }
    }
  });

  // Optional cursor vertical line
  if (cursorTime !== null && Number.isFinite(cursorTime) && cursorTime >= tStart && cursorTime <= tEnd) {
    const cx = xOf(cursorTime);
    parts.push(`<line x1="${cx.toFixed(1)}" y1="${headerHeight}" x2="${cx.toFixed(1)}" y2="${totalHeight - padBottom}" stroke="#f2c14e" stroke-width="1.5" stroke-dasharray="4 3"/>`);
    parts.push(`<rect x="${(cx - 24).toFixed(1)}" y="4" width="48" height="18" rx="2" fill="#d49a3a"/>`);
    parts.push(`<text x="${cx.toFixed(1)}" y="16" text-anchor="middle" fill="#111315" font-size="10" font-weight="700">${cursorTime}</text>`);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

export default {
  parseVcd,
  formatVcdValue,
  getSignalValueAt,
  getVcdSnapshotAt,
  renderVcdSvg,
};
