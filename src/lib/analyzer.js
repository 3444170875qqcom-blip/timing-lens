/**
 * TimingLens v0.5.0 — Timing Diff, Bottleneck Diagnostics & Visual SVG/Markdown Exporters
 * Zero external dependencies. Works identically in Node CLI, MCP Server, VS Code, and Browser.
 */

function round3(n) {
  return n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 1000) / 1000;
}

function round2(n) {
  return n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
}

function fmtSigned(n, unit = "", digits = 3) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "N/A";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}${unit ? " " + unit : ""}`;
}

function escapeXml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getWorstPath(report, type) {
  return (report.paths || []).filter((path) => path.type === type).reduce((worst, path) => {
    if (!worst || (path.slack !== null && (worst.slack === null || path.slack < worst.slack))) return path;
    return worst;
  }, null);
}

function getWorstSetupPath(report) {
  return getWorstPath(report, "setup");
}

/**
 * Compare a baseline report against a head/new report.
 */
export function diffReports(baseReport, headReport) {
  const bSum = baseReport.summary || {};
  const hSum = headReport.summary || {};
  const bWorst = getWorstSetupPath(baseReport);
  const hWorst = getWorstSetupPath(headReport);

  const deltaWns = bSum.wns !== null && hSum.wns !== null ? round3(hSum.wns - bSum.wns) : null;
  const deltaTns = bSum.tns !== null && hSum.tns !== null ? round3(hSum.tns - bSum.tns) : null;
  const deltaWhs = bSum.whs !== null && hSum.whs !== null ? round3(hSum.whs - bSum.whs) : null;
  const deltaFmaxMhz =
    bSum.fmaxMhz !== null && hSum.fmaxMhz !== null ? round2(hSum.fmaxMhz - bSum.fmaxMhz) : null;
  const deltaFmaxPct =
    bSum.fmaxMhz && hSum.fmaxMhz ? round2(((hSum.fmaxMhz - bSum.fmaxMhz) / bSum.fmaxMhz) * 100) : null;
  const deltaDataDelay =
    bWorst?.dataDelay !== null &&
    bWorst?.dataDelay !== undefined &&
    hWorst?.dataDelay !== null &&
    hWorst?.dataDelay !== undefined
      ? round3(hWorst.dataDelay - bWorst.dataDelay)
      : null;

  let verdict = "UNCHANGED";
  const statusRegressed = bSum.status === "MET" && hSum.status === "VIOLATED";
  const statusFixed = bSum.status === "VIOLATED" && hSum.status === "MET";
  const holdViolatedWorse =
    hSum.whs !== null &&
    hSum.whs !== undefined &&
    hSum.whs < 0 &&
    (bSum.whs === null || bSum.whs === undefined || hSum.whs < bSum.whs - 0.005);

  if (statusRegressed || holdViolatedWorse) {
    verdict = "REGRESSED";
  } else if (statusFixed) {
    verdict = "IMPROVED";
  } else if (deltaWns !== null) {
    if (deltaWns < -0.005) verdict = "REGRESSED";
    else if (deltaWns > 0.005) verdict = "IMPROVED";
    else if (deltaWhs !== null && deltaWhs < -0.005) verdict = "REGRESSED";
    else if (deltaWhs !== null && deltaWhs > 0.005) verdict = "IMPROVED";
  } else if (deltaWhs !== null) {
    if (deltaWhs < -0.005) verdict = "REGRESSED";
    else if (deltaWhs > 0.005) verdict = "IMPROVED";
  } else if (deltaFmaxMhz !== null) {
    if (deltaFmaxMhz > 0.05) verdict = "IMPROVED";
    else if (deltaFmaxMhz < -0.05) verdict = "REGRESSED";
  }

  // Match setup paths by (to) endpoint in primary corner to show top improved & regressed endpoints
  const bCorner = baseReport.corners?.[0]?.name || null;
  const hCorner = headReport.corners?.[0]?.name || null;
  const bByTo = new Map();
  for (const p of (baseReport.paths || []).filter((x) => x.type === "setup" && (!bCorner || x.corner === bCorner))) {
    if (!bByTo.has(p.to) || p.slack < bByTo.get(p.to).slack) bByTo.set(p.to, p);
  }
  const hByTo = new Map();
  for (const p of (headReport.paths || []).filter((x) => x.type === "setup" && (!hCorner || x.corner === hCorner))) {
    if (!hByTo.has(p.to) || p.slack < hByTo.get(p.to).slack) hByTo.set(p.to, p);
  }

  const endpointDeltas = [];
  for (const [to, bp] of bByTo.entries()) {
    const hp = hByTo.get(to);
    if (hp) {
      endpointDeltas.push({
        endpoint: to,
        baseFrom: bp.from,
        headFrom: hp.from,
        baseSlack: bp.slack,
        headSlack: hp.slack,
        deltaSlack: round3(hp.slack - bp.slack),
        baseDataDelay: bp.dataDelay,
        headDataDelay: hp.dataDelay,
      });
    }
  }

  const topImprovedPaths = endpointDeltas
    .filter((d) => d.deltaSlack > 0)
    .sort((a, b) => b.deltaSlack - a.deltaSlack)
    .slice(0, 6);
  const topRegressedPaths = endpointDeltas
    .filter((d) => d.deltaSlack < 0)
    .sort((a, b) => a.deltaSlack - b.deltaSlack)
    .slice(0, 6);

  return {
    baseDesign: baseReport.designName,
    headDesign: headReport.designName,
    verdict,
    base: {
      wns: bSum.wns,
      tns: bSum.tns,
      whs: bSum.whs,
      fmaxMhz: bSum.fmaxMhz,
      status: bSum.status,
      worstDataDelay: bWorst?.dataDelay ?? null,
      worstPath: bWorst ? `${bWorst.from} -> ${bWorst.to}` : null,
    },
    head: {
      wns: hSum.wns,
      tns: hSum.tns,
      whs: hSum.whs,
      fmaxMhz: hSum.fmaxMhz,
      status: hSum.status,
      worstDataDelay: hWorst?.dataDelay ?? null,
      worstPath: hWorst ? `${hWorst.from} -> ${hWorst.to}` : null,
    },
    deltaWns,
    deltaTns,
    deltaWhs,
    deltaFmaxMhz,
    deltaFmaxPct,
    deltaDataDelay,
    topImprovedPaths,
    topRegressedPaths,
  };
}

/**
 * Diagnose timing bottlenecks and produce actionable RTL/constraint closure advice.
 */
export function diagnoseBottlenecks(report) {
  const findings = [];
  const sum = report.summary || {};
  const worstSetup = getWorstSetupPath(report);
  const targetPeriod = report.clocks?.[0]?.periodNs ?? worstSetup?.relationship ?? null;

  const failedClock = report.clocks?.find((clock) => clock.verdict === "FAIL");
  if (sum.wns < 0 || failedClock) {
    findings.push({
      severity: "critical",
      category: "Setup Violation",
      title: sum.wns < 0
        ? `Setup WNS violated by ${Math.abs(sum.wns).toFixed(3)} ns`
        : `nextpnr reported a setup violation for '${failedClock.name}' at ${failedClock.freqMhz} MHz`,
      detail: worstSetup?.slack < 0
        ? `Worst path ${worstSetup.from} -> ${worstSetup.to} has data delay ${worstSetup.dataDelay ?? "?"} ns over a ${worstSetup.relationship ?? targetPeriod ?? "?"} ns window.`
        : "See the reported setup timing for the failing clock domain.",
      recommendation:
        "Insert a pipeline register stage to split the critical combinational cone (e.g., register multiplier products or adder tree midpoint), or enable register retiming.",
    });
  }

  if (worstSetup) {
    if (worstSetup.routePct !== null && worstSetup.routePct >= 60) {
      findings.push({
        severity: "warn",
        category: "Routing Dominated",
        title: `Routing accounts for ${worstSetup.routePct.toFixed(1)}% of critical path delay (${worstSetup.routeDelay} ns route vs ${worstSetup.logicDelay} ns logic)`,
        detail: `High interconnect delay on ${worstSetup.from} -> ${worstSetup.to} typically indicates high net fanout or distant floorplan placement.`,
        recommendation:
          "Replicate high-fanout source registers (MAX_FANOUT / dont_touch duplicates), add a pipeline register near the destination, or apply physical Pblock/LogicLock constraints.",
      });
    } else if (worstSetup.logicPct !== null && worstSetup.logicPct >= 55) {
      findings.push({
        severity: "warn",
        category: "Logic Depth Dominated",
        title: `Logic accounts for ${worstSetup.logicPct.toFixed(1)}% of critical path delay (${worstSetup.levels ?? "?"} levels)`,
        detail: `Deep combinational chain between ${worstSetup.from} and ${worstSetup.to}.`,
        recommendation:
          "Restructure serial arithmetic into balanced adder trees, infer hardened DSP48/embedded multiplier blocks, or pipeline the datapath.",
      });
    }

    if (worstSetup.levels !== null && worstSetup.levels >= 7) {
      findings.push({
        severity: "warn",
        category: "Combinational Depth",
        title: `Deep combinational path: ${worstSetup.levels} logic levels`,
        detail: `Exceeding 6-7 LUT/cell levels at 100-200+ MHz leaves little routing slack.`,
        recommendation: "Break the cone with an intermediate flip-flop stage or enable synthesis retiming.",
      });
    }

    const maxFanoutStage = (worstSetup.stages || []).reduce(
      (best, st) => (st.fanout && (!best || st.fanout > best.fanout) ? st : best),
      null
    );
    if (maxFanoutStage && maxFanoutStage.fanout >= 16) {
      findings.push({
        severity: "warn",
        category: "High Fanout Net",
        title: `Net '${maxFanoutStage.resource}' has fanout ${maxFanoutStage.fanout} (${maxFanoutStage.incrNs} ns)`,
        detail: `High-fanout nets force wide routing detours across multiple slices/LABs.`,
        recommendation: `Apply (* max_fanout = 12 *) or duplicate the driving register feeding '${maxFanoutStage.resource}'.`,
      });
    }

    if (worstSetup.clockSkew !== null && Math.abs(worstSetup.clockSkew) >= 1.0) {
      const isIoPath = !/~reg|reg\[|\/C$|\/D$/i.test(worstSetup.from) || !/~reg|reg\[|\/C$|\/D$/i.test(worstSetup.to);
      findings.push({
        severity: "info",
        category: isIoPath ? "I/O Boundary Path" : "Clock Skew Anomaly",
        title: `Large clock skew (${worstSetup.clockSkew} ns) on critical path ${worstSetup.from} -> ${worstSetup.to}`,
        detail: isIoPath
          ? "Critical path begins or terminates at an external chip pin (virtual/board I/O delay + pad buffer skew)."
          : "Significant clock arrival difference between launch and latch registers.",
        recommendation: isIoPath
          ? "Pack boundary registers into IOB / Fast Input-Output Register cells to stabilize pin-to-register timing and remove routing variance."
          : "Verify both registers sit on the same global clock buffer (BUFG / GCLK) and avoid gated clocks.",
      });
    }
  }

  if (sum.whs !== null && sum.whs < 0) {
    findings.push({
      severity: "critical",
      category: "Hold Violation",
      title: `Hold WHS violated (${sum.whs} ns)`,
      detail: "Hold violations are frequency-independent and will break silicon at any clock rate.",
      recommendation: "Check clock tree skew, remove combinational clock gating, and verify multicycle -hold exceptions.",
    });
  }

  if ((report.unconstrainedPaths?.total || 0) > 0) {
    findings.push({
      severity: "warn",
      category: "Unconstrained Paths",
      title: `${report.unconstrainedPaths.total} unconstrained clock/port items detected`,
      detail: "Unconstrained paths are excluded from STA sign-off and can mask real hardware failures.",
      recommendation: "Audit SDC/XDC with `timinglens lint-sdc` to constrain all clocks and I/O ports.",
    });
  }

  if (sum.status === "UNKNOWN") {
    findings.push({
      severity: "warn",
      category: "Missing Timing Data",
      title: "No setup or hold slack available",
      detail: "The supplied report contains no usable constrained timing results.",
      recommendation: "Export a timing summary with detailed paths and include the target clock constraints.",
    });
  } else if (findings.length === 0 && sum.status === "MET") {
    findings.push({
      severity: "ok",
      category: "Timing Closed",
      title: `Timing MET with ${sum.wns !== null ? `+${sum.wns.toFixed(3)} ns` : "positive"} setup margin`,
      detail: `Achieved ${sum.fmaxMhz ?? "N/A"} MHz Fmax with 0 failing endpoints and clean hold margin (${sum.whs ?? "N/A"} ns).`,
      recommendation: "Ready for bitstream generation / tapeout sign-off; lock baseline in CI via `timinglens ci-gate`.",
    });
  }

  return findings;
}

/**
 * Render a dark-blueprint Critical Path Waterfall SVG.
 */
export function exportCriticalPathSvg(report, opts = {}) {
  const width = opts.width || 880;
  const pathType = opts.pathType ?? "setup";
  const paths = (report.paths || []).filter((p) => p.type === pathType);
  const primaryCorner = report.corners?.[0]?.name || null;
  const cornerPaths = paths.filter((p) => p.corner === primaryCorner);
  const topPaths = (cornerPaths.length ? cornerPaths : paths).slice(0, opts.maxPaths || 8);

  const worst = pathType !== "setup" && report.criticalPath?.type === pathType
    ? report.criticalPath
    : topPaths[0];
  const hasStages = worst && Array.isArray(worst.stages) && worst.stages.length > 0;

  if (hasStages) {
    // Stage-by-stage delay waterfall for Vivado / OpenSTA
    const stages = worst.stages.slice(0, 14);
    const rowH = 28;
    const topPad = 62;
    const leftPad = 240;
    const rightPad = 76;
    const barMaxW = width - leftPad - rightPad;
    const height = topPad + stages.length * rowH + 34;
    const totalIncr = Math.max(
      0.001,
      stages.reduce((acc, s) => acc + Math.max(0, s.incrNs || 0), 0)
    );

    const out = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:#111315;font-family:'JetBrains Mono',Consolas,monospace;">`,
      `<rect x="0" y="0" width="${width}" height="46" fill="#191d21"/>`,
      `<text x="16" y="20" fill="#d49a3a" font-size="12" font-weight="700">CRITICAL PATH WATERFALL · ${escapeXml(report.designName)} (${escapeXml(report.vendor.toUpperCase())})</text>`,
      `<text x="16" y="37" fill="#9aa4af" font-size="10.5">${escapeXml(worst.from)} → ${escapeXml(worst.to)} · Slack: ${fmtSigned(worst.slack, "ns")} · Data Delay: ${worst.dataDelay ?? "?"} ns</text>`,
    ];

    let acc = 0;
    stages.forEach((st, idx) => {
      const y = topPad + idx * rowH;
      const incr = Math.max(0, st.incrNs || 0);
      const xStart = leftPad + (acc / totalIncr) * barMaxW;
      const barW = Math.max(3, (incr / totalIncr) * barMaxW);
      acc += incr;

      const isNet = st.kind === "net";
      const fill = isNet ? "#d49a3a" : "#4fb37c";
      const label = `${st.cell} · ${(st.resource || "").split("/").slice(-1)[0]}`;
      const shortLbl = label.length > 30 ? `${label.slice(0, 27)}...` : label;

      out.push(`<text x="14" y="${y + 16}" fill="#dce3ea" font-size="10.5">${escapeXml(shortLbl)}</text>`);
      out.push(`<rect x="${leftPad}" y="${y + 4}" width="${barMaxW}" height="18" fill="#191d21" rx="2"/>`);
      out.push(`<rect x="${xStart.toFixed(1)}" y="${y + 4}" width="${barW.toFixed(1)}" height="18" fill="${fill}" rx="2"/>`);
      out.push(`<text x="${width - 12}" y="${y + 16}" text-anchor="end" fill="#e6eaee" font-size="10.5">${incr.toFixed(3)} ns</text>`);
    });

    out.push(
      `<rect x="16" y="${height - 22}" width="10" height="10" fill="#4fb37c"/><text x="32" y="${height - 13}" fill="#9aa4af" font-size="10">Logic Cell</text>`,
      `<rect x="116" y="${height - 22}" width="10" height="10" fill="#d49a3a"/><text x="132" y="${height - 13}" fill="#9aa4af" font-size="10">Interconnect / Net</text>`,
      `</svg>`
    );
    return out.join("\n");
  }

  // Multi-path Data Delay vs Clock Period bar chart (ideal for Quartus TimeQuest tables)
  const rowH = 34;
  const topPad = 64;
  const leftPad = 240;
  const rightPad = 95;
  const barMaxW = width - leftPad - rightPad;
  const rows = topPaths.length ? topPaths : [];
  const height = topPad + Math.max(1, rows.length) * rowH + 34;
  const period = report.clocks?.[0]?.periodNs || rows[0]?.relationship || 10;
  const maxVal = Math.max(period * 1.15, ...rows.map((r) => (r.dataDelay || 0) * 1.08), 10);

  const periodX = leftPad + (period / maxVal) * barMaxW;
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="background:#111315;font-family:'JetBrains Mono',Consolas,monospace;">`,
    `<rect x="0" y="0" width="${width}" height="48" fill="#191d21"/>`,
    `<text x="16" y="21" fill="#d49a3a" font-size="12" font-weight="700">TOP ${escapeXml(pathType.toUpperCase())} PATHS · ${escapeXml(report.designName)} · ${escapeXml(report.device)}</text>`,
    `<text x="16" y="38" fill="#9aa4af" font-size="10.5">Status: ${report.summary.status} · WNS: ${fmtSigned(report.summary.wns, "ns")} · Fmax: ${report.summary.fmaxMhz ?? "N/A"} MHz · Clock Period: ${period.toFixed(3)} ns</text>`,
  ];

  rows.forEach((p, idx) => {
    const y = topPad + idx * rowH;
    const delay = Math.max(0, p.dataDelay || 0);
    const barW = Math.max(4, (delay / maxVal) * barMaxW);
    const violated = p.slack < 0;
    const fill = violated ? "#d9534f" : "#4fb37c";
    const lbl = `${p.from} -> ${p.to}`;
    const shortLbl = lbl.length > 31 ? `${lbl.slice(0, 28)}...` : lbl;

    out.push(`<text x="14" y="${y + 18}" fill="#dce3ea" font-size="10.5">${escapeXml(shortLbl)}</text>`);
    out.push(`<rect x="${leftPad}" y="${y + 5}" width="${barMaxW}" height="20" fill="#191d21" rx="2"/>`);
    out.push(`<rect x="${leftPad}" y="${y + 5}" width="${barW.toFixed(1)}" height="20" fill="${fill}" rx="2"/>`);
    out.push(`<text x="${(leftPad + Math.min(barW + 6, barMaxW - 56)).toFixed(1)}" y="${y + 18}" fill="#e6eaee" font-size="10">${delay.toFixed(3)} ns</text>`);
    out.push(
      `<text x="${width - 12}" y="${y + 18}" text-anchor="end" fill="${violated ? "#ff7b72" : "#7ee787"}" font-size="10.5" font-weight="700">${fmtSigned(p.slack, "ns")}</text>`
    );
  });

  // Clock period dashed line
  out.push(
    `<line x1="${periodX.toFixed(1)}" y1="${topPad - 6}" x2="${periodX.toFixed(1)}" y2="${height - 26}" stroke="#d49a3a" stroke-width="1.5" stroke-dasharray="4 3"/>`,
    `<text x="${(periodX + 4).toFixed(1)}" y="${topPad - 8}" fill="#d49a3a" font-size="9.5">Period ${period.toFixed(1)} ns</text>`,
    `<text x="16" y="${height - 10}" fill="#8c96a1" font-size="10">Corner: ${escapeXml(primaryCorner || "Default")} · Generated locally by TimingLens</text>`,
    `</svg>`
  );
  return out.join("\n");
}

/**
 * Export a concise Markdown report (suitable for GitHub Job Summary / PR comments / CLI).
 */
export function exportMarkdownReport(report, diff = null) {
  const s = report.summary || {};
  const lines = [];
  const badge = { MET: "PASS (MET)", VIOLATED: "FAIL (VIOLATED)", UNKNOWN: "UNKNOWN" }[s.status];

  lines.push(`## TimingLens Report: \`${report.designName}\` — **${badge}**`);
  lines.push("");
  lines.push(`- **Vendor / Tool:** ${report.vendorLabel} (\`${report.toolVersion}\`)`);
  lines.push(`- **Device / Process:** \`${report.device}\``);
  lines.push(`- **Clocks:** ${(report.clocks || []).map((c) => `\`${c.name}\` (${c.periodNs} ns / ${c.freqMhz} MHz)`).join(", ") || "None"}`);
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Setup WNS | ${fmtSigned(s.wns, "ns")} |`);
  lines.push(`| Setup TNS | ${fmtSigned(s.tns, "ns")} |`);
  lines.push(`| Hold WHS | ${fmtSigned(s.whs, "ns")} |`);
  lines.push(`| Worst Fmax | ${s.fmaxMhz !== null ? `${s.fmaxMhz.toFixed(2)} MHz` : "N/A"} |`);
  lines.push(`| Failing Endpoints | ${s.failingEndpoints} |`);
  lines.push("");

  if (report.corners && report.corners.length > 1) {
    lines.push("### Multi-Corner Breakdown");
    lines.push("| Corner | Fmax (MHz) | Setup WNS (ns) | Setup TNS (ns) | Hold WHS (ns) |");
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    for (const c of report.corners) {
      lines.push(
        `| ${c.name} | ${c.fmaxMhz !== null ? c.fmaxMhz.toFixed(2) : "—"} | ${c.wns !== null ? c.wns.toFixed(3) : "—"} | ${c.tns !== null ? c.tns.toFixed(3) : "—"} | ${c.whs !== null ? c.whs.toFixed(3) : "—"} |`
      );
    }
    lines.push("");
  }

  const topSetup = (report.paths || []).filter((p) => p.type === "setup").slice(0, 5);
  if (topSetup.length) {
    lines.push("### Top Critical Setup Paths");
    lines.push("| Slack (ns) | From | To | Data Delay (ns) | Clock Skew (ns) |");
    lines.push("| ---: | --- | --- | ---: | ---: |");
    for (const p of topSetup) {
      lines.push(
        `| ${p.slack.toFixed(3)} | \`${p.from}\` | \`${p.to}\` | ${p.dataDelay !== null ? p.dataDelay.toFixed(3) : "—"} | ${p.clockSkew !== null ? p.clockSkew.toFixed(3) : "—"} |`
      );
    }
    lines.push("");
  }

  if (diff) {
    lines.push(`### Timing Regression Diff (\`${diff.baseDesign}\` → \`${diff.headDesign}\`): **${diff.verdict}**`);
    lines.push("| Metric | Base | Head | Delta |");
    lines.push("| --- | ---: | ---: | ---: |");
    lines.push(`| Setup WNS (ns) | ${diff.base.wns ?? "—"} | ${diff.head.wns ?? "—"} | ${fmtSigned(diff.deltaWns, "ns")} |`);
    lines.push(`| Setup TNS (ns) | ${diff.base.tns ?? "—"} | ${diff.head.tns ?? "—"} | ${fmtSigned(diff.deltaTns, "ns")} |`);
    lines.push(`| Fmax (MHz) | ${diff.base.fmaxMhz ?? "—"} | ${diff.head.fmaxMhz ?? "—"} | ${fmtSigned(diff.deltaFmaxMhz, "MHz", 2)} |`);
    lines.push(`| Worst Data Delay (ns) | ${diff.base.worstDataDelay ?? "—"} | ${diff.head.worstDataDelay ?? "—"} | ${fmtSigned(diff.deltaDataDelay, "ns")} |`);
    lines.push("");
  }

  const diags = diagnoseBottlenecks(report);
  if (diags.length) {
    lines.push("### Bottleneck Diagnostics");
    for (const d of diags) {
      lines.push(`- **[${d.severity.toUpperCase()} · ${d.category}]** ${d.title} — ${d.recommendation}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Compact JSON summary suitable for CI artifacts and MCP responses.
 */
export function exportJsonSummary(report) {
  const worstSetup = getWorstSetupPath(report);
  return {
    vendor: report.vendor,
    toolVersion: report.toolVersion,
    designName: report.designName,
    device: report.device,
    summary: report.summary,
    clocks: report.clocks,
    corners: report.corners,
    worstSetupPath: worstSetup
      ? {
          corner: worstSetup.corner,
          slack: worstSetup.slack,
          from: worstSetup.from,
          to: worstSetup.to,
          dataDelay: worstSetup.dataDelay,
          clockSkew: worstSetup.clockSkew,
          logicDelay: worstSetup.logicDelay,
          routeDelay: worstSetup.routeDelay,
          logicPct: worstSetup.logicPct,
          routePct: worstSetup.routePct,
          levels: worstSetup.levels,
        }
      : null,
    unconstrainedPaths: report.unconstrainedPaths,
    diagnostics: diagnoseBottlenecks(report),
    ...(report.vendor === "nextpnr" && {
      tool: report.tool,
      fmaxMHz: report.fmaxMHz,
      targetMHz: report.targetMHz,
      wnsNs: report.wnsNs,
      status: report.status,
      criticalPath: report.criticalPath,
      stages: report.stages,
      maxDelays: report.maxDelays,
    }),
  };
}

const SARIF_SCHEMA = "https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/schemas/sarif-schema-2.1.0.json";

function artifactUri(file) {
  const normalized = file.replace(/\\/g, "/");
  const encodePath = (value) => value.split("/").map(encodeURIComponent).join("/");
  if (normalized.startsWith("//")) return `file:${encodePath(normalized)}`;
  if (/^[A-Za-z]:\//.test(normalized)) return `file:///${normalized.slice(0, 2)}${encodePath(normalized.slice(2))}`;
  if (normalized.startsWith("/")) return `file://${encodePath(normalized)}`;
  return encodePath(normalized);
}

/**
 * Export normalized timing and/or lint results as a SARIF 2.1.0 object.
 * Use a repository-relative sourcePath when supplying files for code scanning.
 */
export function exportSarif(analysis, sdcLintResult) {
  const rules = [];
  const ruleIndices = new Map();
  const results = [];

  function addResult(ruleId, ruleName, level, message, file, line) {
    if (!ruleIndices.has(ruleId)) {
      ruleIndices.set(ruleId, rules.length);
      rules.push({ id: ruleId, shortDescription: { text: ruleName } });
    }
    results.push({
      ruleId,
      ruleIndex: ruleIndices.get(ruleId),
      level,
      message: { text: message },
      locations: [{
        physicalLocation: {
          artifactLocation: { uri: artifactUri(file) },
          region: { startLine: line ?? 1 },
        },
      }],
    });
  }

  if (analysis) {
    for (const [type, label, slack] of [
      ["setup", "Setup WNS", analysis.summary.wns],
      ["hold", "Hold WHS", analysis.summary.whs],
    ]) {
      const worstClock = type === "setup" && analysis.clocks.find((clock) => clock.verdict === "FAIL" && clock.wns === slack);
      if (!(slack < 0) && !worstClock) continue;
      const path = getWorstPath(analysis, type);
      const matchingPath = path?.slack === slack ? path : null;
      const endpoints = matchingPath ? ` on ${matchingPath.from} -> ${matchingPath.to}` : worstClock ? ` on clock '${worstClock.name}'` : "";
      const message = slack === null
        ? `Setup timing failed at ${worstClock.freqMhz} MHz${endpoints}.`
        : `${label} ${slack.toFixed(3)} ns${endpoints}.`;
      addResult(`STA_${type.toUpperCase()}`, `${label} timing violation`, "error",
        message, analysis.sourcePath ?? "timing-report.rpt", matchingPath?.line ?? worstClock?.line);
    }
  }

  if (sdcLintResult) {
    const levels = { error: "error", warn: "warning", info: "note" };
    for (const finding of sdcLintResult.diagnostics) {
      addResult(finding.code, `Timing constraint rule ${finding.code}`, levels[finding.severity],
        finding.message, sdcLintResult.sourcePath ?? "constraints.sdc", finding.line);
    }
  }

  return {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [{ tool: { driver: { name: "TimingLens", rules } }, results }],
  };
}

export default {
  diffReports,
  diagnoseBottlenecks,
  exportCriticalPathSvg,
  exportMarkdownReport,
  exportJsonSummary,
  exportSarif,
};
