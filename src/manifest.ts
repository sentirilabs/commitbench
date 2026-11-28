import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { commitExists, pathExistsAtCommit } from "./git.ts";
import type { CaseManifest, LoadedCase, ValidationIssue } from "./types.ts";

export function loadCases(casesDir: string): LoadedCase[] {
  const absDir = path.resolve(casesDir);
  if (!existsSync(absDir)) {
    throw new Error(`Cases directory does not exist: ${absDir}`);
  }

  const entries = readdirSync(absDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name));

  const cases: LoadedCase[] = [];
  for (const entry of entries) {
    const dir = path.join(absDir, entry.name);
    const manifestPath = path.join(dir, "manifest.json");
    if (!existsSync(manifestPath)) continue;

    const raw = readFileSync(manifestPath, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Invalid JSON in ${manifestPath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const manifest = parsed as CaseManifest;
    cases.push({
      id: entry.name,
      name: manifest.name?.trim() || entry.name,
      dir,
      manifestPath,
      manifest,
    });
  }

  return cases;
}

export async function validateCase(loaded: LoadedCase): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const m = loaded.manifest;
  const pushErr = (message: string) =>
    issues.push({ caseId: loaded.id, level: "error", message });
  const pushWarn = (message: string) =>
    issues.push({ caseId: loaded.id, level: "warn", message });

  if (!m.repo || typeof m.repo !== "string") {
    pushErr("Missing required string field `repo`.");
  }
  if (!m.commit || typeof m.commit !== "string") {
    pushErr("Missing required string field `commit`.");
  }
  if (!m.test_command || typeof m.test_command !== "string") {
    pushErr("Missing required string field `test_command`.");
  }
  if (!m.prompt && !m.prompt_file) {
    pushErr("Must specify either `prompt` or `prompt_file`.");
  }
  if (!Array.isArray(m.hidden_tests) || m.hidden_tests.length === 0) {
    pushErr("`hidden_tests` must be a non-empty array of repo-relative paths.");
  }

  if (issues.length > 0) return issues;

  const isLocalPath = existsSync(m.repo) && statSync(m.repo).isDirectory();
  if (!isLocalPath) {
    pushWarn(`Repo '${m.repo}' is not a local directory; skipping commit/path inspection.`);
    return issues;
  }

  const hasCommit = await commitExists(m.repo, m.commit);
  if (!hasCommit) {
    pushErr(`Commit '${m.commit}' not found in ${m.repo}.`);
    return issues;
  }

  const hasParent = await commitExists(m.repo, `${m.commit}^`);
  if (!hasParent) {
    pushErr(`Parent commit '${m.commit}^' not found (is this a root commit?).`);
  }

  if (m.prompt_file) {
    const hasPromptFile = await pathExistsAtCommit(m.repo, m.commit, m.prompt_file);
    if (!hasPromptFile) {
      pushErr(`prompt_file '${m.prompt_file}' not found at commit ${m.commit}.`);
    }
  }

  const hiddenRev = m.hidden_from || m.commit;
  if (m.hidden_from && !(await commitExists(m.repo, m.hidden_from))) {
    pushErr(`hidden_from commit '${m.hidden_from}' not found in ${m.repo}.`);
    return issues;
  }

  for (const testPath of m.hidden_tests) {
    const exists = await pathExistsAtCommit(m.repo, hiddenRev, testPath);
    if (!exists) {
      pushErr(`hidden_tests path '${testPath}' not found at commit ${hiddenRev}.`);
    }
  }

  return issues;
}
