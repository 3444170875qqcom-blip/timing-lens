/**
 * TimingLens v0.5.0 — Zero-Dependency SDC / XDC Constraint Parser & Linter
 * Parses create_clock, create_generated_clock, set_input_delay, set_output_delay,
 * set_clock_groups, set_false_path, set_multicycle_path, derive_clock_uncertainty,
 * and emits actionable lint diagnostics + target Fmax summary.
 */

function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function round3(n) {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

/**
 * Join Tcl backslash line continuations while preserving starting line numbers.
 */
function preprocessSdcLines(text) {
  const rawLines = String(text || "").split(/\r?\n/);
  const logical = [];
  let buf = "";
  let startLine = 1;

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const trimmed = rawLines[i].trim();
    if (!buf && (!trimmed || trimmed.startsWith("#"))) continue;

    if (!buf) startLine = lineNo;
    if (trimmed.endsWith("\\")) {
      buf += `${trimmed.slice(0, -1)} `;
    } else {
      buf += trimmed;
      logical.push({ line: startLine, text: buf.trim() });
      buf = "";
    }
  }
  if (buf.trim()) {
    logical.push({ line: startLine, text: buf.trim() });
  }
  return logical;
}

function extractFlagValue(cmd, flag) {
  const re = new RegExp(`${flag}\\s+(?:\\{([^}]+)\\}|"([^"]+)"|(\\S+))`);
  const m = cmd.match(re);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? "").trim();
}

/**
 * Parse and lint SDC / XDC constraints.
 * @param {string} text
 */
export function lintSdc(text) {
  const statements = preprocessSdcLines(text);
  const clocks = [];
  const generatedClocks = [];
  const inputDelays = [];
  const outputDelays = [];
  const clockGroups = [];
  const falsePaths = [];
  const multicyclePaths = [];
  let hasClockUncertainty = false;
  const diagnostics = [];

  for (const stmt of statements) {
    const s = stmt.text;
    const cmdName = s.split(/\s+/)[0];

    if (cmdName === "create_clock") {
      const period = Number(extractFlagValue(s, "-period"));
      const name = extractFlagValue(s, "-name") || (s.match(/\[get_(?:ports|pins|nets)\s+\{?([^\}\]]+)\}?\]/)?.[1] || `clk_${clocks.length}`).trim();
      const waveform = extractFlagValue(s, "-waveform");
      const freqMhz = Number.isFinite(period) && period > 0 ? round2(1000 / period) : null;
      clocks.push({
        line: stmt.line,
        name,
        periodNs: Number.isFinite(period) ? period : null,
        freqMhz,
        waveform: waveform || (Number.isFinite(period) ? `0 ${round3(period / 2)}` : null),
        raw: s,
      });
      if (!Number.isFinite(period) || period <= 0) {
        diagnostics.push({
          severity: "error",
          code: "SDC001",
          line: stmt.line,
          message: `create_clock '${name}' is missing a valid positive -period value.`,
          recommendation: "Specify a positive period in nanoseconds, e.g. create_clock -name clk -period 10.000 [get_ports {clk}].",
        });
      } else if (period < 1.0) {
        diagnostics.push({
          severity: "warn",
          code: "SDC007",
          line: stmt.line,
          message: `Clock '${name}' period ${period} ns (${freqMhz} MHz) is aggressively tight (< 1 ns).`,
          recommendation: "Verify timescale units (ns vs ps) and confirm target FPGA/ASIC speed grade supports > 1 GHz.",
        });
      }
    } else if (cmdName === "create_generated_clock") {
      const name = extractFlagValue(s, "-name") || `gen_clk_${generatedClocks.length}`;
      const divideBy = Number(extractFlagValue(s, "-divide_by")) || 1;
      const multiplyBy = Number(extractFlagValue(s, "-multiply_by")) || 1;
      const source = extractFlagValue(s, "-source");
      generatedClocks.push({ line: stmt.line, name, divideBy, multiplyBy, source, raw: s });
    } else if (cmdName === "set_input_delay") {
      const clock = extractFlagValue(s, "-clock");
      const delayMatch = s.match(/(?:-max|-min|-clock\s+\S+)\s+(-?\d+(?:\.\d+)?)\s+\[/);
      inputDelays.push({ line: stmt.line, clock, delayNs: delayMatch ? Number(delayMatch[1]) : null, raw: s });
    } else if (cmdName === "set_output_delay") {
      const clock = extractFlagValue(s, "-clock");
      const delayMatch = s.match(/(?:-max|-min|-clock\s+\S+)\s+(-?\d+(?:\.\d+)?)\s+\[/);
      outputDelays.push({ line: stmt.line, clock, delayNs: delayMatch ? Number(delayMatch[1]) : null, raw: s });
    } else if (cmdName === "set_clock_groups") {
      const asyncFlag = /-asynchronous|-exclusive|-physically_exclusive|-logically_exclusive/.test(s);
      clockGroups.push({ line: stmt.line, asynchronous: asyncFlag, raw: s });
    } else if (cmdName === "set_false_path") {
      falsePaths.push({ line: stmt.line, raw: s });
      // Detect dangerous wildcard or overly broad false paths
      if (/\*\s*[\}\]]|\[all_inputs\]|\[all_outputs\]|\[all_registers\]|\[all_clocks\]/.test(s)) {
        diagnostics.push({
          severity: "warn",
          code: "SDC005",
          line: stmt.line,
          message: `Broad wildcard/collection in set_false_path: '${s}'`,
          recommendation: "Narrow set_false_path to specific CDC synchronizer registers or static configuration ports, or use set_max_delay -datapath_only.",
        });
      } else if (!/-to\b/.test(s) && /-from\s+\[get_ports\s+\{[^}]*\s+[^}]*\}\]/.test(s)) {
        diagnostics.push({
          severity: "info",
          code: "SDC006",
          line: stmt.line,
          message: `One-sided port-list set_false_path disables setup/hold checks from multiple input ports (${s}).`,
          recommendation: "Confirm these input ports are intentionally asynchronous or benchmarked internally; otherwise remove set_false_path for I/O sign-off.",
        });
      }
    } else if (cmdName === "set_multicycle_path") {
      const setupFlag = /-setup/.test(s);
      const holdFlag = /-hold/.test(s);
      multicyclePaths.push({ line: stmt.line, setup: setupFlag, hold: holdFlag, raw: s });
    } else if (cmdName === "derive_clock_uncertainty" || cmdName === "set_clock_uncertainty") {
      hasClockUncertainty = true;
    }
  }

  // Global checks
  if (clocks.length === 0) {
    diagnostics.push({
      severity: "error",
      code: "SDC002",
      line: 1,
      message: "No create_clock constraint found in file.",
      recommendation: "Define at least one primary clock with create_clock -name <clk> -period <ns> [get_ports {<clk>}].",
    });
  }

  if (clocks.length > 0 && inputDelays.length === 0) {
    diagnostics.push({
      severity: "warn",
      code: "SDC003",
      line: 1,
      message: "Missing set_input_delay constraints — input ports will remain unconstrained.",
      recommendation: "Add set_input_delay -clock <clk> -max/-min <ns> for synchronous input ports.",
    });
  }

  if (clocks.length > 0 && outputDelays.length === 0) {
    diagnostics.push({
      severity: "warn",
      code: "SDC004",
      line: 1,
      message: "Missing set_output_delay constraints — output ports will remain unconstrained.",
      recommendation: "Add set_output_delay -clock <clk> -max/-min <ns> for synchronous output ports.",
    });
  }

  if (clocks.length > 0 && !hasClockUncertainty) {
    diagnostics.push({
      severity: "warn",
      code: "SDC008",
      line: 1,
      message: "Missing derive_clock_uncertainty or set_clock_uncertainty.",
      recommendation: "Add derive_clock_uncertainty (Quartus) or set_clock_uncertainty (Vivado/OpenSTA) to model PLL/board jitter.",
    });
  }

  if (clocks.length >= 2 && clockGroups.length === 0) {
    diagnostics.push({
      severity: "warn",
      code: "SDC009",
      line: clocks[1].line,
      message: `Detected ${clocks.length} primary clocks (${clocks.map((c) => c.name).join(", ")}) without set_clock_groups.`,
      recommendation: "Declare asynchronous clock domains with set_clock_groups -asynchronous or constrain CDC paths with set_max_delay -datapath_only.",
    });
  }

  // Check multicycle setup without paired hold
  const hasSetupMc = multicyclePaths.some((m) => m.setup || !m.hold);
  const hasHoldMc = multicyclePaths.some((m) => m.hold);
  if (hasSetupMc && !hasHoldMc) {
    diagnostics.push({
      severity: "warn",
      code: "SDC010",
      line: multicyclePaths[0].line,
      message: "set_multicycle_path -setup found without a corresponding -hold adjustment.",
      recommendation: "Pair set_multicycle_path -setup N with set_multicycle_path -hold (N-1) so hold checks stay anchored to launch edge 0.",
    });
  }

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warnCount = diagnostics.filter((d) => d.severity === "warn").length;
  const infoCount = diagnostics.filter((d) => d.severity === "info").length;

  return {
    statementCount: statements.length,
    clocks,
    generatedClocks,
    inputDelays,
    outputDelays,
    clockGroups,
    falsePaths,
    multicyclePaths,
    hasClockUncertainty,
    diagnostics,
    summary: {
      status: errorCount > 0 ? "FAIL" : warnCount > 0 ? "WARN" : "PASS",
      errors: errorCount,
      warnings: warnCount,
      infos: infoCount,
      clockCount: clocks.length + generatedClocks.length,
    },
  };
}

export default {
  lintSdc,
};
