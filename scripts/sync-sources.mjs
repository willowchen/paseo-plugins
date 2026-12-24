#!/usr/bin/env node
// Refresh vendored plugin sources and registry metadata from pinned upstream revisions.
//
// Usage:
//   node scripts/sync-sources.mjs            # sync every enabled plugin from catalog.json
//   node scripts/sync-sources.mjs <id>       # sync one plugin (owner/slug)
//
// Requirements on the build machine: Node 22+, curl and tar on PATH. The repository is public,
// so GitHub downloads use plain HTTPS without credentials.
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(await readFile(path.join(ROOT, "catalog.json"), "utf8"));
const only = process.argv[2];

function githubArchiveUrl(repository, commit) {
  const parsed = new URL(repository);
  if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
    throw new Error(`unsupported upstream repository for archive sync: ${repository}`);
  }
  const [owner, repo] = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/");
  if (!owner || !repo) throw new Error(`invalid GitHub repository: ${repository}`);
  return `https://codeload.github.com/${owner}/${repo.replace(/\.git$/, "")}/tar.gz/${commit}`;
}

function downloadFile(url, output) {
  execFileSync("curl", ["-fsSL", "--retry", "3", "--retry-delay", "2", url, "-o", output], {
    stdio: "inherit",
  });
}

async function syncPlugin(entry) {
  const commit = entry.upstream?.commit;
  if (!/^[0-9a-f]{40,64}$/.test(commit ?? "")) {
    throw new Error(`${entry.id}: upstream.commit must be a pinned hex commit`);
  }
  if (!entry.upstream?.repository) throw new Error(`${entry.id}: upstream.repository required`);

  const work = await mkdtemp(path.join(tmpdir(), "paseo-plugin-sync-"));
  try {
    const archive = path.join(work, "source.tar.gz");
    downloadFile(githubArchiveUrl(entry.upstream.repository, commit), archive);

    const extract = path.join(work, "extract");
    await mkdir(extract, { recursive: true });
    // Relative paths keep GNU tar from reading the Windows drive colon as a remote host.
    execFileSync("tar", ["-xzf", "source.tar.gz", "-C", "extract"], {
      cwd: work,
      stdio: "inherit",
    });
    const entries = await readdir(extract, { withFileTypes: true });
    const top = entries.filter((item) => item.isDirectory());
    if (top.length !== 1) throw new Error(`${entry.id}: unexpected archive layout`);
    const upstreamPluginPath = entry.upstream.pluginPath ?? "";
    if (
      upstreamPluginPath &&
      (upstreamPluginPath.includes("\\") ||
        upstreamPluginPath.startsWith("/") ||
        upstreamPluginPath.split("/").some((part) => !part || part === "." || part === ".."))
    ) {
      throw new Error(`${entry.id}: invalid upstream.pluginPath: ${upstreamPluginPath}`);
    }
    const extractedSource = upstreamPluginPath
      ? path.join(extract, top[0].name, ...upstreamPluginPath.split("/"))
      : path.join(extract, top[0].name);
    if (!(await stat(extractedSource)).isDirectory()) {
      throw new Error(`${entry.id}: upstream.pluginPath is not a directory: ${upstreamPluginPath}`);
    }

    const destination = path.join(ROOT, entry.pluginPath);
    await rm(destination, { recursive: true, force: true });
    await cp(extractedSource, destination, { recursive: true });

    const metadataUrl =
      entry.metadataUrl ?? `https://plugins.paseo.sh/plugins/${entry.id}.json`;
    const metadataPath = path.join(ROOT, entry.metadata);
    await mkdir(path.dirname(metadataPath), { recursive: true });
    const metadataTmp = path.join(work, "metadata.json");
    downloadFile(metadataUrl, metadataTmp);
    const metadata = JSON.parse(await readFile(metadataTmp, "utf8"));
    if (metadata.id !== entry.id) {
      throw new Error(`${metadataUrl} returned plugin ${metadata.id}, expected ${entry.id}`);
    }
    await writeFile(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
    console.log(`sync-sources: updated ${entry.id} @ ${commit.slice(0, 12)}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const entries = (catalog.plugins ?? []).filter(
  (entry) => entry.enabled && (!only || entry.id === only),
);
if (only && entries.length === 0) {
  console.error(`sync-sources: no enabled plugin matches ${only}`);
  process.exit(1);
}
for (const entry of entries) {
  await syncPlugin(entry);
}
console.log("sync-sources: done. Review changes, commit sources + metadata, then run build-registry.");
