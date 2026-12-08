"""Generate TimingLens icons (16/48/128) and 6 store assets (5x 1280x800 + 1x 440x280)."""
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
with open(os.path.join(ROOT, "package.json"), encoding="utf-8") as package_file:
    VERSION = json.load(package_file)["version"]
EXT_ICONS = os.path.join(ROOT, "extension", "icons")
VSC_MEDIA = os.path.join(ROOT, "vscode-extension", "media")
ASSETS_DIR = os.path.join(ROOT, "dist", "store_assets")

os.makedirs(EXT_ICONS, exist_ok=True)
os.makedirs(VSC_MEDIA, exist_ok=True)
os.makedirs(ASSETS_DIR, exist_ok=True)

BG = (17, 19, 21)
BG2 = (25, 29, 33)
LINE = (42, 49, 56)
PAPER = (247, 244, 238)
INK = (230, 234, 238)
DIM = (140, 150, 161)
GOLD = (212, 154, 58)
GREEN = (79, 179, 124)
RED = (224, 108, 117)
BLUE = (93, 169, 233)


def load_font(size, bold=False, mono=False):
    candidates = []
    if mono:
        candidates += [
            "C:/Windows/Fonts/consolab.ttf" if bold else "C:/Windows/Fonts/consola.ttf",
            "C:/Windows/Fonts/lucon.ttf",
        ]
    else:
        candidates += [
            "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
        ]
    for p in candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def draw_icon(size):
    scale = 4
    S = size * scale
    img = Image.new("RGBA", (S, S), (17, 19, 21, 255))
    d = ImageDraw.Draw(img)
    pad = int(S * 0.10)
    bw = max(4, int(S * 0.06))
    d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=int(S * 0.14), fill=BG2, outline=GOLD, width=bw)

    # Crisp square-wave clock pulse in gold + green timing bar
    y_hi = int(S * 0.34)
    y_lo = int(S * 0.62)
    xs = [int(S * p) for p in (0.20, 0.34, 0.34, 0.56, 0.56, 0.72, 0.72, 0.82)]
    ys = [y_lo, y_lo, y_hi, y_hi, y_lo, y_lo, y_hi, y_hi]
    pts = list(zip(xs, ys))
    d.line(pts, fill=GOLD, width=max(4, int(S * 0.075)), joint="curve")

    # Green slack bar underneath
    bar_y = int(S * 0.74)
    d.rounded_rectangle([int(S * 0.22), bar_y, int(S * 0.78), bar_y + max(4, int(S * 0.08))], radius=4, fill=GREEN)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def make_icons():
    for sz in (16, 48, 128):
        im = draw_icon(sz)
        im.save(os.path.join(EXT_ICONS, f"icon{sz}.png"), "PNG")
        if sz == 128:
            im.save(os.path.join(VSC_MEDIA, "icon128.png"), "PNG")


def base_canvas(kicker, title, subtitle):
    img = Image.new("RGB", (1280, 800), BG)
    d = ImageDraw.Draw(img)
    # Top brand header
    d.rectangle([0, 0, 1280, 68], fill=BG2)
    d.line([0, 68, 1280, 68], fill=LINE, width=2)
    d.rectangle([38, 24, 58, 44], outline=GOLD, width=3)
    d.polygon([(38, 24), (58, 24), (38, 44)], fill=GOLD)
    d.text((70, 22), f"TimingLens v{VERSION}", font=load_font(22, bold=True, mono=True), fill=INK)
    d.text((905, 25), "100% LOCAL · ZERO CLOUD UPLOAD", font=load_font(16, bold=True, mono=True), fill=GOLD)

    d.text((48, 92), kicker.upper(), font=load_font(15, bold=True, mono=True), fill=GOLD)
    d.text((48, 118), title, font=load_font(36, bold=True), fill=INK)
    d.text((48, 166), subtitle, font=load_font(19), fill=DIM)
    return img, d


def draw_kpi(d, x, y, w, h, label, value, color=INK):
    d.rounded_rectangle([x, y, x + w, y + h], radius=6, fill=BG2, outline=LINE, width=2)
    d.text((x + 16, y + 12), label, font=load_font(13, bold=True, mono=True), fill=DIM)
    d.text((x + 16, y + 36), value, font=load_font(24, bold=True, mono=True), fill=color)


def make_slide_1():
    img, d = base_canvas(
        "REAL QUARTUS TIMEQUEST CYCLONE IV E BENCHMARK",
        "Close Timing Faster: dot4_comb (79.09 MHz) -> dot4_pipe1 (125.19 MHz)",
        "Parse 250 KB .sta.rpt reports locally — instant WNS/TNS/Fmax multi-corner diff & critical-path bars.",
    )
    draw_kpi(d, 48, 215, 280, 88, "BASELINE (dot4_comb)", "-2.644 ns WNS", RED)
    draw_kpi(d, 348, 215, 280, 88, "PIPELINED (dot4_pipe1)", "+2.012 ns WNS", GREEN)
    draw_kpi(d, 648, 215, 280, 88, "FMAX GAIN (+58.3%)", "+46.10 MHz", GOLD)
    draw_kpi(d, 948, 215, 284, 88, "TNS ELIMINATED", "-35.478 -> 0.000", GREEN)

    # Panel box
    d.rounded_rectangle([48, 326, 1232, 748], radius=8, fill=BG2, outline=LINE, width=2)
    d.text((74, 348), "SLOW 1200mV 85C MODEL · CRITICAL PATH DELAY COMPARISON (10.000 ns / 100 MHz TARGET)", font=load_font(16, bold=True, mono=True), fill=GOLD)

    rows = [
        ("dot4_comb  a0[3] -> y[15]~reg0", 13.002, "-2.644 ns", RED),
        ("dot4_comb  a0[5] -> y[15]~reg0", 12.948, "-2.590 ns", RED),
        ("dot8_comb  aq4[0] -> y[15]~reg0", 13.634, "-3.710 ns", RED),
        ("dot8_pipe1 pq5[1] -> y[18]~reg0", 9.514, "+0.382 ns", GREEN),
        ("dot4_pipe2 y[12]~reg0 -> y[12]", 4.822, "+0.582 ns", GREEN),
        ("dot4_pipe1 y[8]~reg0 -> y[8]", 3.435, "+2.012 ns", GREEN),
    ]
    bar_x = 460
    bar_max = 600
    period_x = bar_x + int((10.0 / 15.0) * bar_max)
    for i, (lbl, val, slk, col) in enumerate(rows):
        y = 398 + i * 54
        d.text((74, y + 8), lbl, font=load_font(16, mono=True), fill=INK)
        d.rounded_rectangle([bar_x, y + 4, bar_x + bar_max, y + 34], radius=4, fill=BG)
        bw = int((val / 15.0) * bar_max)
        d.rounded_rectangle([bar_x, y + 4, bar_x + bw, y + 34], radius=4, fill=col)
        d.text((bar_x + bw + 10, y + 9), f"{val:.3f} ns", font=load_font(14, bold=True, mono=True), fill=INK)
        d.text((1108, y + 8), slk, font=load_font(16, bold=True, mono=True), fill=col)

    d.line([period_x, 386, period_x, 725], fill=GOLD, width=3)
    d.text((period_x + 8, 706), "10.0 ns Clock Period", font=load_font(14, bold=True, mono=True), fill=GOLD)
    img.save(os.path.join(ASSETS_DIR, "tl_1_hero_closure_1280x800.png"), "PNG")


def make_slide_2():
    img, d = base_canvas(
        "VIVADO & OPENSTA STAGE-BY-STAGE WATERFALL",
        "Pinpoint Logic vs Interconnect Routing Bottlenecks Instantly",
        "Auto-detects AMD/Xilinx Vivado, Intel Quartus TimeQuest, and OpenSTA / PrimeTime reports.",
    )
    draw_kpi(d, 48, 215, 280, 88, "DESIGN (Zynq-7020)", "zynq_axi_dma", INK)
    draw_kpi(d, 348, 215, 280, 88, "SETUP WNS (200 MHz)", "-1.426 ns", RED)
    draw_kpi(d, 648, 215, 280, 88, "ROUTE / LOGIC SPLIT", "70.2% / 29.8%", GOLD)
    draw_kpi(d, 948, 215, 284, 88, "HIGH FANOUT NET", "fo=38 (1.482 ns)", RED)

    d.rounded_rectangle([48, 326, 1232, 748], radius=8, fill=BG2, outline=LINE, width=2)
    d.text((74, 348), "STAGE WATERFALL · u_sg_fetch/desc_len_reg[21]/C -> u_axi_mm/burst_rem_reg[11]/D (6.188 ns)", font=load_font(16, bold=True, mono=True), fill=GOLD)

    stages = [
        ("FDRE (C->Q)", 0.456, GREEN),
        ("net desc_len[21] (fo=38)", 1.482, GOLD),
        ("LUT6 burst_align_i_1", 0.124, GREEN),
        ("net burst_align (fo=16)", 1.024, GOLD),
        ("LUT4 rem_sub_i_4", 0.124, GREEN),
        ("net rem_s[4] (fo=4)", 0.718, GOLD),
        ("CARRY4 x3 chain", 0.961, GREEN),
        ("net rem_calc + mux", 1.299, GOLD),
    ]
    bar_x = 410
    bar_max = 680
    total = 6.188
    acc = 0.0
    for i, (lbl, incr, col) in enumerate(stages):
        y = 392 + i * 41
        d.text((74, y + 4), lbl, font=load_font(16, mono=True), fill=INK)
        d.rounded_rectangle([bar_x, y + 2, bar_x + bar_max, y + 28], radius=3, fill=BG)
        x0 = bar_x + int((acc / total) * bar_max)
        w = max(8, int((incr / total) * bar_max))
        acc += incr
        d.rounded_rectangle([x0, y + 2, x0 + w, y + 28], radius=3, fill=col)
        d.text((1114, y + 4), f"{incr:.3f} ns", font=load_font(15, bold=True, mono=True), fill=INK)
    img.save(os.path.join(ASSETS_DIR, "tl_2_vivado_waterfall_1280x800.png"), "PNG")


def make_slide_3():
    img, d = base_canvas(
        "ZERO-INSTALL IEEE 1364 VCD WAVEFORM VIEWER",
        "Inspect AXI-Stream & Async FIFO CDC Waveforms in VS Code or Browser",
        "No GTKWave startup lag: scrub timestamps, zoom windows, decode Hex/Bin/Dec buses, export SVG.",
    )
    d.rounded_rectangle([48, 224, 1232, 748], radius=8, fill=BG2, outline=LINE, width=2)
    d.text((74, 246), "axi_stream_handshake.vcd · Timescale 1ns · Cursor @ 35 ns (Radix: HEX)", font=load_font(16, bold=True, mono=True), fill=GOLD)

    # Draw clock + handshake + hex bus ribbons
    tracks = [
        ("clk", "clk", GOLD),
        ("rst_n", "high_after_10", GREEN),
        ("tvalid", "valid_20_80", GREEN),
        ("tready", "backpressure", GREEN),
        ("tdata[15:0]", "bus", BLUE),
        ("tlast", "pulse_70", GREEN),
    ]
    x0, x1 = 270, 1180
    w = x1 - x0
    for idx, (name, kind, col) in enumerate(tracks):
        yt = 296 + idx * 68
        yh, ym, yl = yt + 12, yt + 30, yt + 48
        d.line([64, yt + 62, 1210, yt + 62], fill=LINE, width=1)
        d.text((74, ym - 10), name, font=load_font(17, bold=True, mono=True), fill=INK)
        if kind == "clk":
            pts = []
            for k in range(20):
                px0 = x0 + int((k / 20) * w)
                px1 = x0 + int(((k + 1) / 20) * w)
                py = yh if k % 2 == 1 else yl
                if pts:
                    pts.append((px0, py))
                else:
                    pts.append((px0, py))
                pts.append((px1, py))
            d.line(pts, fill=col, width=3)
        elif kind == "bus":
            segs = [(0.0, 0.2, "0x0000"), (0.2, 0.3, "0x00A5"), (0.3, 0.4, "0x1234"), (0.4, 0.7, "0x2345"), (0.7, 0.8, "0xCAFE"), (0.8, 1.0, "0x0000")]
            for a, b, txt in segs:
                sx0, sx1 = x0 + int(a * w), x0 + int(b * w)
                poly = [(sx0, ym), (sx0 + 8, yh), (sx1 - 8, yh), (sx1, ym), (sx1 - 8, yl), (sx0 + 8, yl)]
                d.polygon(poly, fill=(26, 46, 66), outline=BLUE)
                d.text(((sx0 + sx1) // 2 - 28, ym - 9), txt, font=load_font(14, bold=True, mono=True), fill=INK)
        else:
            high_spans = {
                "high_after_10": [(0.1, 1.0)],
                "valid_20_80": [(0.2, 0.8)],
                "backpressure": [(0.2, 0.4), (0.6, 1.0)],
                "pulse_70": [(0.7, 0.8)],
            }[kind]
            pts = [(x0, yl)]
            for a, b in high_spans:
                ax, bx = x0 + int(a * w), x0 + int(b * w)
                pts += [(ax, yl), (ax, yh), (bx, yh), (bx, yl)]
            pts.append((x1, yl))
            d.line(pts, fill=col, width=3)

    # Cursor at 35ns
    cx = x0 + int(0.35 * w)
    d.line([cx, 280, cx, 718], fill=GOLD, width=2)
    d.rounded_rectangle([cx - 34, 270, cx + 34, 294], radius=4, fill=GOLD)
    d.text((cx - 22, 274), "35 ns", font=load_font(14, bold=True, mono=True), fill=BG)
    img.save(os.path.join(ASSETS_DIR, "tl_3_vcd_waveform_1280x800.png"), "PNG")


def make_slide_4():
    img, d = base_canvas(
        "SDC / XDC CONSTRAINT LINTER",
        "Catch Unconstrained Clocks, CDC Gaps & Risky False Paths Early",
        "Validate Quartus .sdc and Vivado .xdc constraints before burning 40 minutes on place-and-route.",
    )
    draw_kpi(d, 48, 215, 280, 88, "CLOCKS PARSED", "2 Primary Clocks", GOLD)
    draw_kpi(d, 348, 215, 280, 88, "TARGET FMAX", "200.0 / 25.0 MHz", INK)
    draw_kpi(d, 648, 215, 280, 88, "CDC GROUPS", "MISSING (WARN)", RED)
    draw_kpi(d, 948, 215, 284, 88, "WILDCARD FALSE PATH", "SDC005 FLAGGED", RED)

    d.rounded_rectangle([48, 326, 1232, 748], radius=8, fill=BG2, outline=LINE, width=2)
    diags = [
        ("WARN · SDC009 · L2", "Detected 2 primary clocks (sys_clk, spi_clk) without set_clock_groups.", "Fix: Add set_clock_groups -asynchronous or set_max_delay -datapath_only on CDC synchronizers.", RED),
        ("WARN · SDC005 · L3", "Broad wildcard/collection in set_false_path -from [all_inputs].", "Fix: Narrow set_false_path to verified async ports so synchronous inputs remain signed off.", RED),
        ("WARN · SDC008 · L1", "Missing derive_clock_uncertainty or set_clock_uncertainty.", "Fix: Model PLL & board jitter to avoid optimistic setup sign-off.", GOLD),
        ("INFO · SDC006 · L5", "Verified timing.sdc clock clk = 10.000 ns (100.0 MHz) with input/output delays.", "Clean 100 MHz Cyclone IV E baseline ready for TimeQuest.", GREEN),
    ]
    for i, (code, msg, fix, col) in enumerate(diags):
        y = 354 + i * 94
        d.rounded_rectangle([72, y, 1208, y + 80], radius=4, fill=BG, outline=LINE, width=1)
        d.rectangle([72, y, 79, y + 80], fill=col)
        d.text((96, y + 10), f"[{code}]  {msg}", font=load_font(17, bold=True, mono=True), fill=INK)
        d.text((96, y + 44), fix, font=load_font(15), fill=DIM)
    img.save(os.path.join(ASSETS_DIR, "tl_4_sdc_linter_1280x800.png"), "PNG")


def make_slide_5():
    img, d = base_canvas(
        "VS CODE + EDGE / FIREFOX + CLI + STDIO MCP + GITHUB ACTION",
        "One Zero-Dependency Engine Across IDE, Browser, AI Agents & CI",
        "Gate PR timing regressions with exit-code enforcement and connect MCP directly to Claude/Cursor/Codex.",
    )
    cards = [
        ("VS CODE & OPEN VSX", f"timinglens-v{VERSION}.vsix", ["Right-click .rpt / .vcd / .sdc", "Interactive WNS & Fmax Webview", "Before/After report diff panel", "Zero external npm runtime deps"]),
        ("CLI & GITHUB ACTION", "timinglens ci-gate", ["Exits code 1 when WNS < threshold", "Writes GitHub Job Summary MD", "Exports waterfall & VCD SVGs", "Runs in < 30 ms in CI containers"]),
        ("STDIO MCP SERVER", "timinglens-mcp", ["analyze_timing_report", "diff_timing_reports", "inspect_vcd (cursor + SVG)", "lint_sdc (CDC + false paths)"]),
    ]
    for i, (tag, head, bullets) in enumerate(cards):
        x = 48 + i * 400
        d.rounded_rectangle([x, 232, x + 378, 742], radius=8, fill=BG2, outline=GOLD if i == 1 else LINE, width=2)
        d.text((x + 24, 258), tag, font=load_font(15, bold=True, mono=True), fill=GOLD)
        d.text((x + 24, 290), head, font=load_font(24, bold=True, mono=True), fill=INK)
        d.line([x + 24, 336, x + 354, 336], fill=LINE, width=2)
        for bi, b in enumerate(bullets):
            d.text((x + 24, 366 + bi * 54), f"•  {b}", font=load_font(17), fill=INK)
        d.rounded_rectangle([x + 24, 650, x + 354, 710], radius=4, fill=BG, outline=LINE, width=1)
        footer_txt = ["MIT Licensed · Free $0", "PASS: WNS +2.012 >= 0.0 ns", "JSON-RPC 2.0 · Offline"][i]
        d.text((x + 40, 670), footer_txt, font=load_font(15, bold=True, mono=True), fill=GREEN if i == 1 else GOLD)
    img.save(os.path.join(ASSETS_DIR, "tl_5_vscode_mcp_ci_1280x800.png"), "PNG")


def make_promo():
    img = Image.new("RGB", (440, 280), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 439, 279], outline=GOLD, width=3)
    d.rectangle([28, 28, 48, 48], outline=GOLD, width=3)
    d.polygon([(28, 28), (48, 28), (28, 48)], fill=GOLD)
    d.text((60, 26), "TimingLens v0.5", font=load_font(22, bold=True, mono=True), fill=INK)
    d.text((28, 74), "Zero-Upload FPGA / ASIC", font=load_font(26, bold=True), fill=INK)
    d.text((28, 108), "STA, VCD & SDC Toolkit", font=load_font(26, bold=True), fill=GOLD)
    d.text((28, 154), "Quartus · Vivado · OpenSTA · IEEE 1364 VCD", font=load_font(14, mono=True), fill=DIM)
    d.rounded_rectangle([28, 192, 412, 248], radius=5, fill=BG2, outline=LINE, width=1)
    d.text((44, 204), "dot4_comb -> dot4_pipe1", font=load_font(13, mono=True), fill=DIM)
    d.text((44, 222), "79.09 MHz -> 125.19 MHz (+4.656 ns WNS)", font=load_font(14, bold=True, mono=True), fill=GREEN)
    img.save(os.path.join(ASSETS_DIR, "promo_small_440x280.png"), "PNG")


if __name__ == "__main__":
    make_icons()
    make_slide_1()
    make_slide_2()
    make_slide_3()
    make_slide_4()
    make_slide_5()
    make_promo()
    print("Generated icons (16/48/128) and 6 store assets in dist/store_assets/.")
