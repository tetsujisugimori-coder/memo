"use strict";

const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const contracts = require("./ci-evidence-expected.json");

function validPath(relative) {
  return relative.split("/").every(part => part && !part.startsWith(".") && /^[A-Za-z0-9_.-]+$/.test(part));
}

function collect(directory, prefix, files, issues) {
  let dir;
  try {
    dir = fs.lstatSync(directory);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (!dir.isDirectory() || dir.isSymbolicLink()) {
    issues.push("Unsafe source directory: " + prefix);
    return;
  }
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    const full = path.join(directory, entry.name);
    if (!validPath(relative) || relative === "manifest.json" || entry.isSymbolicLink()) {
      issues.push("Excluded unsafe entry: " + relative);
    } else if (entry.isDirectory()) {
      collect(full, relative + "/", files, issues);
    } else if (entry.isFile()) {
      files.set(relative, full);
    } else {
      issues.push("Excluded special entry: " + relative);
    }
  }
}

function resolveExpected(expected, observed, issues) {
  const launcherRoots = [...new Set(observed.filter(name => /^launcher\/run-[A-Za-z0-9]+\//.test(name))
    .map(name => name.split("/")[1]))];
  const usesLauncher = expected.some(name => name.startsWith("launcher/run-*/"));
  if (usesLauncher && launcherRoots.length !== 1) issues.push("Expected one launcher run directory");
  const commandRoot = launcherRoots.length === 1 ? launcherRoots[0] : "run-*";
  return expected.map(name => name.replace(/^launcher\/run-\*\//, "launcher/" + commandRoot + "/")).sort();
}

function stage({ artifact, contract, workspace, destination, identity, producerState, outputPrepared = true, issues = [] }) {
  const source = path.join(workspace, contract.root);
  fs.mkdirSync(destination, { recursive: false });
  const files = new Map();
  try {
    if (!outputPrepared) issues.push("The output root was not cleared for this CI job");
    else {
      for (const directory of contract.directories ?? [""]) {
        collect(path.join(source, directory), directory ? directory + "/" : "", files, issues);
      }
    }
  } catch (error) { issues.push("Source traversal failed: " + error.code); }
  const observed = [...files.keys()].sort();
  const expected = resolveExpected(contract.expected, observed, issues);
  const names = new Set();
  const generated = [];
  for (const relative of observed) {
    const folded = relative.toLowerCase();
    if (names.has(folded)) {
      issues.push("Case-insensitive duplicate entry: " + relative);
      continue;
    }
    names.add(folded);
    try {
      const bytes = fs.readFileSync(files.get(relative));
      const target = path.join(destination, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: "wx" });
      generated.push({ path: relative, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    } catch (error) { issues.push("Failed to stage " + relative + ": " + error.code); }
  }
  const actual = new Set(generated.map(file => file.path));
  const required = new Set(expected);
  const missing = expected.filter(file => !actual.has(file));
  const unexpected = generated.map(file => file.path).filter(file => !required.has(file));
  const matched = !missing.length && !unexpected.length && !issues.length;
  const outcome = producerState === "success" ? (matched ? "success" : "failure")
    : producerState === "failure" ? "failure"
      : producerState === "cancelled" ? "interrupted" : "unknown";
  const manifest = {
    schema: "memo-nexus-ci-evidence/v1", artifact, ...identity, producerState, outcome,
    completeness: outcome === "success" ? "PASS" : generated.length ? "PARTIAL" : "UNKNOWN",
    expectedPatterns: contract.expected, expected, observed, generated, missing, unexpected, issues
  };
  fs.writeFileSync(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  return manifest;
}

function revision(workspace, ref) {
  return execFileSync("git", ["rev-parse", "--verify", ref], { cwd: workspace, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

async function jobId(env) {
  const run = env.GITHUB_RUN_ID;
  const attempt = env.GITHUB_RUN_ATTEMPT;
  if (!/^\d+$/.test(run) || !/^\d+$/.test(attempt) || !env.EVIDENCE_JOB_TOKEN) throw Error("Actions identity is incomplete");
  const url = new URL("/repos/" + env.GITHUB_REPOSITORY + "/actions/runs/" + run + "/attempts/" + attempt + "/jobs?per_page=100", env.GITHUB_API_URL);
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + env.EVIDENCE_JOB_TOKEN, Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw Error("Actions job metadata returned HTTP " + response.status);
  const { jobs, total_count: count } = await response.json();
  if (!Array.isArray(jobs) || count > jobs.length) throw Error("Actions job metadata is incomplete");
  const matches = jobs.filter(job => job.name === env.EVIDENCE_JOB_NAME && job.run_id === Number(run));
  if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id)) throw Error("Could not uniquely select Actions job ID");
  return matches[0].id;
}

async function main(env) {
  const workspace = env.GITHUB_WORKSPACE;
  const artifact = env.EVIDENCE_ARTIFACT;
  const contract = Object.hasOwn(contracts, artifact) && contracts[artifact];
  if (!contract) throw Error("Unknown CI evidence contract");
  const issues = [];
  const head = env.EVIDENCE_TARGET_HEAD;
  let tree = null, checkout = null, job = null;
  try {
    if (!/^[a-f0-9]{40}$/.test(head)) throw Error("Invalid target HEAD");
    tree = revision(workspace, head + "^{tree}");
    checkout = { head: revision(workspace, "HEAD"), tree: revision(workspace, "HEAD^{tree}") };
    execFileSync("git", ["merge-base", "--is-ancestor", head, checkout.head],
      { cwd: workspace, stdio: "ignore" });
  } catch { issues.push("Target or checkout Git identity unavailable"); }
  try { job = await jobId(env); } catch (error) { issues.push(error.message); }
  const base = path.join(env.RUNNER_TEMP, "memo-evidence");
  fs.mkdirSync(base, { recursive: true });
  const manifest = stage({
    artifact, contract, workspace, destination: path.join(base, artifact),
    identity: { target: { head, tree }, checkout, runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT, jobId: job, jobName: env.EVIDENCE_JOB_NAME },
    producerState: env.EVIDENCE_PRODUCER_STATE, outputPrepared: env.EVIDENCE_OUTPUT_PREPARED === "true", issues
  });
  console.log("CI evidence " + artifact + ": " + manifest.completeness + " (" + manifest.generated.length + " files)");
  if (manifest.completeness !== "PASS") {
    console.error("Manifest incomplete: " + [...manifest.issues, ...manifest.missing, ...manifest.unexpected].join(", "));
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.env).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { stage };
