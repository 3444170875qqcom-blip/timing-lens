# TimingLens v0.5.0 — Multi-Store Listing Copy

## 1. VS Code Marketplace & Open VSX ($0)
- **Publisher**: `zhiqiangli`
- **Extension ID**: `zhiqiangli.timinglens`
- **Package**: `dist/timinglens-v0.5.0.vsix`
- **Display Name**: TimingLens — FPGA/ASIC STA, VCD Waveform & SDC Linter
- **Short Description**: Zero-upload local Static Timing Analysis (.sta.rpt / Vivado / OpenSTA), IEEE 1364 VCD waveform viewer, critical-path waterfall SVG, timing diff, and SDC/XDC linter.
- **Categories**: Visualization, Linters, Programming Languages
- **Tags**: `fpga, asic, quartus, vivado, opensta, vcd, waveform, sdc, xdc, verilog`

## 2. Microsoft Edge Add-ons ($0) & Chrome Web Store
- **Package**: `dist/timinglens-v0.5.0-chrome-edge.zip`
- **Name**: TimingLens — Local FPGA/ASIC STA, VCD & SDC Side Panel
- **Summary (<=132 chars)**: Zero-upload side panel for Quartus .sta.rpt, Vivado & OpenSTA timing reports, VCD waveforms, timing diffs & SDC linting.
- **Privacy Policy URL**: `https://3444170875qqcom-blip.github.io/timing-lens/privacy.html`
- **Screenshots (`dist/store_assets/`)**:
  1. `tl_1_hero_closure_1280x800.png`
  2. `tl_2_vivado_waterfall_1280x800.png`
  3. `tl_3_vcd_waveform_1280x800.png`
  4. `tl_4_sdc_linter_1280x800.png`
  5. `tl_5_vscode_mcp_ci_1280x800.png`
- **Small Promo Tile**: `promo_small_440x280.png`

## 3. Firefox Add-ons / AMO ($0)
- **Package**: `dist/timinglens-v0.5.0-firefox-amo.zip`
- **Gecko ID**: `timinglens@zhiqiangli.dev`
- **Data Collection Declaration**: `required: ["none"]` (100% local, zero data collected or transmitted)
- **Reviewer Notes**: Pure zero-dependency ES modules (`sidepanel.js` + `lib/*.js`), no remote code, no eval, no obfuscation. Click "Load Built-in Demo" inside the sidebar to inspect real Cyclone IV E Quartus timing closure (`dot4_comb` vs `dot4_pipe1`) and AXI-Stream VCD waveform immediately.
