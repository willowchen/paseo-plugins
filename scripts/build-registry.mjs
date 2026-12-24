#!/usr/bin/env node
// Build registry/index.json and registry/plugins/<owner>/<slug>.json from catalog.json.
//
// The generated git artifact points at this repository's HEAD commit, so every source under
// `pluginPath` must already be committed before running this script. The registry commit that
// follows can then be pushed; the previous commit remains the immutable artifact revision.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COMMIT_RE = /^[0-9a-f]{40,64}$/;

function fail(message) {
  console.error(`build-registry: ${message}`);
  process.exit(1);
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function listingFromDetail(detail) {
  const keys = [
    "id",
    "name",
    "description",
    "translations",
    "license",
    "requirements",
    "categories",
    "author",
    "repository",
    "artifact",
    "icon",
    "media",
    "links",
    "funding",
    "scorecardSummary",
    "submittedAt",
    "reviewedAt",
    "updatedAt",
    "publishedAt",
    "installs",
  ];
  const listing = {};
  for (const key of keys) {
    if (detail[key] !== undefined) listing[key] = detail[key];
  }
  return listing;
}

function assertSafeRelativePath(value, label) {
  if (typeof value !== "string" || !value || value.includes("\\") || value.startsWith("/")) {
    fail(`${label} must be a relative POSIX path`);
  }
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    fail(`${label} contains an invalid path segment: ${value}`);
  }
}

const catalog = JSON.parse(await readFile(path.join(ROOT, "catalog.json"), "utf8"));
if (catalog.schemaVersion !== 1) fail("catalog.json schemaVersion must be 1");
if (!catalog.registry?.name || !catalog.registry?.url) fail("catalog.registry name/url required");
if (typeof catalog.artifactRemote !== "string" || !catalog.artifactRemote) {
  fail("catalog.artifactRemote is required");
}

const pluginPaths = [];
const metadataPaths = [];
for (const entry of catalog.plugins ?? []) {
  if (!PLUGIN_ID_RE.test(entry.id ?? "")) fail(`invalid plugin id: ${entry.id}`);
  assertSafeRelativePath(entry.pluginPath, `${entry.id}.pluginPath`);
  assertSafeRelativePath(entry.metadata, `${entry.id}.metadata`);
  pluginPaths.push(entry.pluginPath);
  metadataPaths.push(entry.metadata);
}

// Every file the artifact references must be committed so the recorded commit can resolve it.
const dirty = git(["status", "--porcelain", "--", ...pluginPaths, ...metadataPaths]);
if (dirty) {
  fail(`commit plugin sources and metadata before building the registry:\n${dirty}`);
}

const artifactCommit = git(["rev-parse", "HEAD"]);
if (!COMMIT_RE.test(artifactCommit)) fail(`unexpected HEAD commit: ${artifactCommit}`);

const categoriesBySlug = new Map((catalog.categories ?? []).map((category) => [category.slug, category]));
const registryDir = path.join(ROOT, "registry");
await rm(path.join(registryDir, "plugins"), { recursive: true, force: true });
await mkdir(path.join(registryDir, "plugins"), { recursive: true });

const listings = [];
const enabledIds = new Set();

for (const entry of catalog.plugins ?? []) {
  if (!entry.enabled) continue;
  if (enabledIds.has(entry.id)) fail(`duplicate plugin id: ${entry.id}`);
  enabledIds.add(entry.id);

  const detailPath = path.join(ROOT, entry.metadata);
  const detail = JSON.parse(await readFile(detailPath, "utf8"));
  if (detail.id !== entry.id) {
    fail(`${entry.metadata} has id ${detail.id}, expected ${entry.id}`);
  }
  if (typeof detail.name !== "string" || typeof detail.description !== "string") {
    fail(`${entry.id} metadata is missing name or description`);
  }
  if (!Array.isArray(detail.categories) || detail.categories.length === 0) {
    fail(`${entry.id} metadata is missing categories`);
  }
  for (const slug of detail.categories) {
    if (!categoriesBySlug.has(slug)) {
      fail(`${entry.id} uses category ${slug}, which is not declared in catalog.categories`);
    }
  }
  if (!Array.isArray(detail.media)) fail(`${entry.id} metadata is missing media`);
  for (const field of ["submittedAt", "reviewedAt", "updatedAt", "publishedAt"]) {
    if (typeof detail[field] !== "string") fail(`${entry.id} metadata is missing ${field}`);
  }
  if (typeof detail.readme !== "string") fail(`${entry.id} metadata is missing readme`);

  const upstreamCommit = entry.upstream?.commit;
  if (!COMMIT_RE.test(upstreamCommit ?? "")) {
    fail(`${entry.id} upstream.commit must be a 40-64 character lowercase hex commit`);
  }

  const installedArtifact = {
    kind: "git",
    remote: catalog.artifactRemote,
    commit: artifactCommit,
    pluginPath: entry.pluginPath,
  };

  const outputDetail = {
    ...detail,
    repository: {
      ...detail.repository,
      url: entry.upstream.repository ?? detail.repository?.url,
      commit: upstreamCommit,
    },
    artifact: installedArtifact,
  };

  const detailOut = path.join(registryDir, "plugins", `${entry.id}.json`);
  await mkdir(path.dirname(detailOut), { recursive: true });
  await writeFile(detailOut, `${JSON.stringify(outputDetail, null, 2)}\n`, "utf8");

  listings.push(listingFromDetail(outputDetail));
}

const featured = (catalog.featured ?? []).filter((id) => enabledIds.has(id));
const index = {
  schemaVersion: 1,
  registry: catalog.registry,
  categories: (catalog.categories ?? []).filter((category) =>
    listings.some((listing) => listing.categories.includes(category.slug)),
  ),
  plugins: listings,
  featured,
  generatedAt: new Date().toISOString(),
};
await writeFile(path.join(registryDir, "index.json"), `${JSON.stringify(index, null, 2)}\n`, "utf8");

console.log(
  `build-registry: wrote ${listings.length} plugin(s) for artifact commit ${artifactCommit}`,
);
for (const listing of listings) {
  console.log(`  - ${listing.id}`);
}
