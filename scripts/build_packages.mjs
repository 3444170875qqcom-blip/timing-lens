#!/usr/bin/env node
/**
 * TimingLens v0.5.1 — Zero-Dependency Package & Store Asset Builder
 * Produces:
 *   - dist/timinglens-v0.5.1.vsix            (Valid OPC zip for VS Code Marketplace + Open VSX)
 *   - dist/timinglens-v0.5.1-chrome-edge.zip (MV3 package for Edge Add-ons + Chrome Web Store)
 *   - dist/timinglens-v0.5.1-firefox-amo.zip (Firefox AMO MV3 with sidebar_action + gecko id + data_collection_permissions)
 *   - dist/store_assets/*                    (5x 1280x800 PNGs + 1x 440x280 promo PNG)
 *   - Syncs src/lib/*.js into extension/lib/, landing/engine/, and vscode-extension/lib/
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const EXT_DIR = path.join(ROOT, "extension");
const VSC_DIR = path.join(ROOT, "vscode-extension");
const LIB_FILES = ["sta_parser.js", "vcd_parser.js", "sdc_lint.js", "analyzer.js"];

// Standard IEEE 802.3 CRC32 table for pure-Node ZIP creation (always POSIX forward slashes!)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Create a standards-compliant ZIP archive buffer from `{ name: string, data: Buffer }[]`.
 * Always uses POSIX `/` separators and Deflate compression.
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed deterministic DOS timestamp (2026-12-06 12:00:00)
  const dosTime = (12 << 11) | (0 << 5) | 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 6;

  for (const entry of entries) {
    const posixName = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBuf = Buffer.from(posixName, "utf8");
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const compData = zlib.deflateRawSync(rawData, { level: 9 });
    const crc = crc32(rawData);

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lfh.writeUInt16LE(8, 8); // Deflate
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compData);

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(8, 10); // Deflate
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compData.length, 20);
    cdh.writeUInt32LE(rawData.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compData.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function walkFiles(dir, baseDir = dir) {
  const results = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (ent.isFile()) {
      results.push({
        rel: path.relative(baseDir, full).replace(/\\/g, "/"),
        full,
      });
    }
  }
  return results;
}

function syncCoreLibs() {
  const targets = [path.join(EXT_DIR, "lib"), path.join(ROOT, "landing", "engine"), path.join(VSC_DIR, "lib")];
  for (const target of targets) {
    fs.mkdirSync(target, { recursive: true });
    for (const f of LIB_FILES) {
      fs.copyFileSync(path.join(ROOT, "src", "lib", f), path.join(target, f));
    }
  }
  fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(VSC_DIR, "LICENSE"));
}

function buildWorkbenchSamples() {
  const sampleDir = path.join(ROOT, "samples");
  const names = fs.readdirSync(sampleDir).filter((name) => /\.(rpt|vcd|sdc|xdc)$/i.test(name)).sort();
  const samples = Object.fromEntries(names.map((name) => {
    const source = fs.readFileSync(path.join(sampleDir, name), "utf8").replace(/\r\n/g, "\n");
    return [name, zlib.gzipSync(source, { level: 9 }).toString("base64")];
  }));
  const moduleText = `// Generated from samples/ by scripts/build_packages.mjs. Values are gzip-compressed base64.\nexport const samples = ${JSON.stringify(samples, null, 2)};\n`;
  fs.writeFileSync(path.join(ROOT, "landing", "workbench_samples.js"), moduleText);
}

function generateIconsAndStoreAssets() {
  const pyScript = path.join(__dirname, "generate_assets.py");
  execFileSync("python", [pyScript], { stdio: "inherit" });
}

function xmlEscape(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildVsix() {
  const pkg = JSON.parse(fs.readFileSync(path.join(VSC_DIR, "package.json"), "utf8"));
  const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".md" ContentType="text/markdown" />
  <Default Extension=".png" ContentType="image/png" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
  <Default Extension=".txt" ContentType="text/plain" />
  <Override PartName="/extension/LICENSE" ContentType="text/plain" />
</Types>
`;

  const vsixManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xmlEscape(pkg.name)}" Version="${xmlEscape(pkg.version)}" Publisher="${xmlEscape(pkg.publisher)}" />
    <DisplayName>${xmlEscape(pkg.displayName)}</DisplayName>
    <Description xml:space="preserve">${xmlEscape(pkg.description)}</Description>
    <Tags>${xmlEscape((pkg.keywords || []).join(","))}</Tags>
    <Categories>${xmlEscape((pkg.categories || []).join(","))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xmlEscape(pkg.engines.vscode)}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui,workspace" />
      <Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="${xmlEscape(pkg.repository.url)}" />
      <Property Id="Microsoft.VisualStudio.Services.Links.GitHub" Value="${xmlEscape(pkg.repository.url)}" />
    </Properties>
    <License>extension/LICENSE</License>
    <Icon>extension/media/icon128.png</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/media/icon128.png" Addressable="true" />
  </Assets>
</PackageManifest>
`;

  const entries = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { name: "extension.vsixmanifest", data: Buffer.from(vsixManifestXml, "utf8") },
  ];

  for (const f of walkFiles(VSC_DIR)) {
    entries.push({
      name: `extension/${f.rel}`,
      data: fs.readFileSync(f.full),
    });
  }

  const outPath = path.join(DIST_DIR, `timinglens-v${pkg.version}.vsix`);
  fs.writeFileSync(outPath, buildZip(entries));
  return outPath;
}

function buildBrowserZips() {
  const baseManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
  const version = baseManifest.version;
  const allFiles = walkFiles(EXT_DIR);

  // 1. Chrome Web Store & Edge Add-ons ZIP
  const edgeEntries = allFiles.map((f) => ({
    name: f.rel,
    data: fs.readFileSync(f.full),
  }));
  const edgePath = path.join(DIST_DIR, `timinglens-v${version}-chrome-edge.zip`);
  fs.writeFileSync(edgePath, buildZip(edgeEntries));

  // 2. Firefox AMO ZIP (with sidebar_action, gecko id, data_collection_permissions)
  const ffManifest = structuredClone(baseManifest);
  ffManifest.permissions = (ffManifest.permissions || []).filter((p) => p !== "sidePanel");
  delete ffManifest.side_panel;
  ffManifest.sidebar_action = {
    default_title: "TimingLens",
    default_panel: "sidepanel.html",
    default_icon: {
      16: "icons/icon16.png",
      48: "icons/icon48.png",
      128: "icons/icon128.png",
    },
  };
  ffManifest.background = {
    scripts: ["background.js"],
    type: "module",
  };
  ffManifest.browser_specific_settings = {
    gecko: {
      id: "timinglens@zhiqiangli.dev",
      strict_min_version: "121.0",
      data_collection_permissions: {
        required: ["none"],
      },
    },
  };

  const ffEntries = allFiles.map((f) => ({
    name: f.rel,
    data: f.rel === "manifest.json" ? Buffer.from(JSON.stringify(ffManifest, null, 2), "utf8") : fs.readFileSync(f.full),
  }));
  const ffPath = path.join(DIST_DIR, `timinglens-v${version}-firefox-amo.zip`);
  fs.writeFileSync(ffPath, buildZip(ffEntries));

  return { edgePath, ffPath };
}

function main() {
  fs.mkdirSync(DIST_DIR, { recursive: true });
  syncCoreLibs();
  buildWorkbenchSamples();
  generateIconsAndStoreAssets();
  const vsixPath = buildVsix();
  const { edgePath, ffPath } = buildBrowserZips();

  for (const p of [vsixPath, edgePath, ffPath]) {
    const st = fs.statSync(p);
    console.log(`Built ${path.relative(ROOT, p)} (${st.size} bytes)`);
  }
}

main();
