#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function findImpact(modules, changedFiles) {
  const importers = new Map();
  const unresolved = new Set();
  for (const { source, dependencies } of modules) {
    for (const dependency of dependencies) {
      if (dependency.couldNotResolve) {
        unresolved.add(source);
        continue;
      }
      if (!importers.has(dependency.resolved)) importers.set(dependency.resolved, []);
      importers.get(dependency.resolved).push(source);
    }
  }
  const visited = new Set(changedFiles);
  const queue = [...visited];
  for (const file of queue) {
    for (const importer of importers.get(file) ?? []) {
      if (visited.has(importer)) continue;
      visited.add(importer);
      queue.push(importer);
    }
  }
  const changed = new Set(changedFiles);
  const files = queue.filter((file) => !changed.has(file)).sort();
  const workspaces = [
    ...new Set(
      files
        .map((file) => file.match(/^(?:apps|services|packages|tools)\/[^/]+/)?.[0])
        .filter(Boolean)
    ),
  ].sort();
  return {
    files,
    workspaces,
    unresolved: [...unresolved].filter((file) => visited.has(file)).sort(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== "report")
    throw new Error("Usage: impact.mjs report <graph> <changed-paths> [base-graph]");
  const [graphPath, changedPaths, baseGraphPath] = process.argv.slice(3);
  const readGraph = (path) => JSON.parse(readFileSync(path, "utf8")).modules;
  const changed = readFileSync(changedPaths, "utf8").split("\0").filter(Boolean);
  const current = readGraph(graphPath);
  const base = baseGraphPath ? readGraph(baseGraphPath) : [];
  const currentPaths = new Set(current.map(({ source }) => source));
  const modules = [...current, ...base.filter(({ source }) => !currentPaths.has(source))];
  // Keep old edges into a file removed by the diff. Its surviving importers
  // may resolve differently on the PR head after the same PR edits them.
  const removed = new Set(
    changed.filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !currentPaths.has(file))
  );
  const historicalEdges = base.map(({ source, dependencies }) => ({
    source,
    dependencies: dependencies.filter(({ resolved }) => removed.has(resolved)),
  }));
  const impact = findImpact([...modules, ...historicalEdges], changed);
  const report = {
    ...impact,
    incomplete: (!baseGraphPath && removed.size > 0) || impact.unresolved.length > 0,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
