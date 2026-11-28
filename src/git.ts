import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { promisify } from "node:util";
import type { DiffStats } from "./types.ts";

const execFileAsync = promisify(execFile);

export interface GitResult {
  stdout: string;
  stderr: string;
}

export async function runGit(args: string[], cwd?: string): Promise<GitResult> {
  const { stdout, stderr } = await execFileAsync("git", args, {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout, stderr };
}

export async function runGitBuffer(args: string[], cwd?: string): Promise<Buffer> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export async function commitExists(repoPath: string, rev: string): Promise<boolean> {
  try {
    await runGit(["cat-file", "-e", `${rev}^{commit}`], repoPath);
    return true;
  } catch {
    return false;
  }
}

export async function pathExistsAtCommit(
  repoPath: string,
  rev: string,
  relPath: string,
): Promise<boolean> {
  const normalized = toGitPath(relPath);
  try {
    await runGit(["cat-file", "-e", `${rev}:${normalized}`], repoPath);
    return true;
  } catch {
    return false;
  }
}

export async function readFileAtCommit(
  repoPath: string,
  rev: string,
  relPath: string,
): Promise<Buffer> {
  const normalized = toGitPath(relPath);
  return runGitBuffer(["show", `${rev}:${normalized}`], repoPath);
}

export async function cloneRepo(source: string, dest: string): Promise<void> {
  const isLocalDir = existsSync(source) && statSync(source).isDirectory();
  const args = isLocalDir
    ? ["clone", "--quiet", "--local", "--no-checkout", source, dest]
    : ["clone", "--quiet", "--no-checkout", source, dest];
  await runGit(args);
}

export async function checkoutCommit(repoDir: string, rev: string): Promise<void> {
  await runGit(["checkout", "--quiet", "--detach", rev], repoDir);
}

export async function clearPaths(repoDir: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const normalized = paths.map(toGitPath);
  await runGit(["rm", "-rf", "--ignore-unmatch", "--", ...normalized], repoDir);
  // Only commit if something was actually removed
  const status = await runGit(["status", "--porcelain"], repoDir);
  if (status.stdout.trim().length > 0) {
    await runGit(
      [
        "-c",
        "user.name=commitbench",
        "-c",
        "user.email=commitbench@local",
        "commit",
        "--quiet",
        "-m",
        "commitbench: clear answer-leaking paths",
      ],
      repoDir,
    );
  }
}

export async function collectDiffStats(repoDir: string, baseRev: string): Promise<DiffStats> {
  // Stage untracked files with intent-to-add so `git diff --numstat` captures new files too.
  await runGit(["add", "--intent-to-add", "."], repoDir).catch(() => {});
  const { stdout } = await runGit(["diff", "--numstat", baseRev], repoDir);

  let filesChanged = 0;
  let insertions = 0;
  let deletions = 0;
  const changedPaths: string[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const [insStr, delStr, ...pathParts] = parts;
    const filePath = pathParts.join("\t");
    filesChanged++;
    changedPaths.push(toGitPath(filePath));
    if (insStr !== "-") insertions += Number.parseInt(insStr, 10) || 0;
    if (delStr !== "-") deletions += Number.parseInt(delStr, 10) || 0;
  }

  return { filesChanged, insertions, deletions, changedPaths };
}

export function toGitPath(p: string): string {
  return p.replaceAll("\\", "/").replace(/^\.\//, "");
}
