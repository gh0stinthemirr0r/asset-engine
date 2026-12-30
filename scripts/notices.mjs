// Node 24. Requires npm ci and a populated Cargo cache for the Windows build.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const entries = [];
const documents = new Map();
const gaps = [];
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const notice = /^(?:unlicen[cs]e|licen[cs]e|notice|copying|ofl|copyright(?:notice)?)(?:[-_][\w.-]+)?(?:\.[\w.-]+)?$/i;

function collect(group, name, version, license, folder, declaredFile) {
  const label = `${group} / ${name}@${version}`;
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && notice.test(e.name) && !/\.(?:m?js|map|ts|rs)$/i.test(e.name))
    .map((e) => join(e.parentPath, e.name).slice(folder.length + 1).split(sep).join("/"))
    .filter((p) => !p.startsWith("node_modules/"));
  if (declaredFile) files.push(declaredFile.split(sep).join("/"));
  const texts = [];
  for (const file of [...new Set(files)].sort()) {
    const body = readFileSync(join(folder, file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trimEnd();
    if (!body || /[\u0000\uFFFD]/u.test(body)) throw new Error(`Unreadable notice for ${label}: ${file}`);
    if (!documents.has(body)) documents.set(body, []);
    documents.get(body).push(`${label} / ${file}`);
    texts.push(body);
  }
  if (!texts.length || files.every((p) => p.endsWith(".spdx"))) {
    const link = group === "Cargo" ? `https://crates.io/crates/${name}/${version}` : `https://www.npmjs.com/package/${name}/v/${version}`;
    gaps.push(`${label} (${license}) — ${texts.length ? "SPDX metadata only" : "no standalone notice file"} — ${link}`);
  }
  entries.push({ label, license, texts });
}

const lock = json(join(root, "package-lock.json"));
for (const [dir, pkg] of Object.entries(lock.packages)) {
  if (!dir || pkg.dev) continue;
  const folder = join(root, dir);
  const manifest = json(join(folder, "package.json"));
  if (manifest.version !== pkg.version) throw new Error(`Install the locked version of ${manifest.name}`);
  collect("npm", manifest.name, pkg.version, pkg.license || manifest.license, folder);
}
const npmCount = entries.length;
const cargo = JSON.parse(execFileSync("cargo", [
  "metadata", "--manifest-path", "src-tauri/Cargo.toml", "--format-version", "1",
  "--locked", "--offline", "--filter-platform", "x86_64-pc-windows-msvc",
], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const nodes = new Map(cargo.resolve.nodes.map((n) => [n.id, n]));
const ids = new Set([cargo.resolve.root]);
for (const id of ids) {
  for (const dep of nodes.get(id).deps) {
    if (dep.dep_kinds.some((kind) => kind.kind !== "dev")) ids.add(dep.pkg);
  }
}
ids.delete(cargo.resolve.root);
for (const pkg of cargo.packages) {
  if (ids.has(pkg.id)) collect("Cargo", pkg.name, pkg.version, pkg.license, dirname(pkg.manifest_path), pkg.license_file);
}

const docs = [...documents].map(([body, files]) => ({ body, files: files.sort() }))
  .sort((a, b) => compare(a.files[0], b.files[0]));
const refs = new Map(docs.map(({ body }, i) => [body, `[${String(i + 1).padStart(3, "0")}]`]));
const lines = [
  `Asset Engine ${lock.version} — Third-party notices`,
  "",
  `This inventory covers ${npmCount} non-development npm packages in package-lock.json`,
  `and ${ids.size} Cargo dependencies reachable through normal and build edges for`,
  "x86_64-pc-windows-msvc. It includes build-time components that may be absent",
  "from the executable. Model weights, the separately installed Python runtime",
  "and its packages, Windows components and installer tools are outside this list.",
  "",
  "Regenerate offline with node scripts/notices.mjs after restoring dependencies.",
  "License expressions come from package metadata. Identical license, copyright",
  "and notice files share a reference number. Text uses LF line endings.",
  "",
  "Packages without standalone license texts in their local distributions",
  "---------------------------------------------------------------------",
  ...gaps.sort(),
  "",
  "Package inventory",
  "-----------------",
];
for (const { label, license, texts } of entries.sort((a, b) => compare(a.label, b.label))) {
  const links = [...new Set(texts.map((text) => refs.get(text)))].sort();
  lines.push(`${label}    ${license || "see package files"}    ${links.join(" ") || "see gaps above"}`);
}
for (const { body, files } of docs) {
  lines.push("", "=".repeat(76), refs.get(body), ...files, "", body);
}
const output = lines.join("\n") + "\n";
if (/[A-Z]:[\\/](?:Users|Devops)\b|\/home\/[^/\s]+\/|https?:\/\/[^\s/]+@/i.test(output)) throw new Error("Check notices for private paths");
writeFileSync(join(root, "THIRD-PARTY-NOTICES.txt"), output);
console.log(`${entries.length} packages, ${docs.length} unique notices, ${gaps.length} gaps`);
