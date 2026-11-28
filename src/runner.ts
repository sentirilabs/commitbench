import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkoutCommit,
  clearPaths,
  cloneRepo,
  collectDiffStats,
  readFileAtCommit,
  runGit,
  toGitPath,
} from "./git.ts";
import type { ArmSpec, CaseRunResult, CaseStatus, LoadedCase } from "./types.ts";

export interface RunOptions {
  timeoutSeconds: number;
  testTimeoutSeconds: number;
  keepWorkspaces: boolean;
  onProgress?: (message: string) => void;
}

export function parseArmSpec(raw: string): ArmSpec {
  const eqIdx = raw.indexOf("=");
  if (eqIdx <= 0 || eqIdx === raw.length - 1) {
    throw new Error(
      `Invalid --arm spec '${raw}'. Expected format: name=command (e.g. --arm "qwen=opencode run -p {prompt}")`,
    );
  }
  const name = raw.slice(0, eqIdx).trim();
  const command = raw.slice(eqIdx + 1).trim();
  if (!name || !command) {
    throw new Error(`Invalid --arm spec '${raw}': both name and command must be non-empty.`);
  }
  return { name, command };
}

export function shellQuote(value: string): string {
  if (process.platform === "win32") {
    return `"${value.replaceAll('"', '\\"')}"`;
  }
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function expandCommandTemplate(
  template: string,
  vars: Record<string, string>,
): string {
  return template.replace(/\{([a-z_]+)\}/g, (match, key: string) => {
    if (!(key in vars)) return match;
    return shellQuote(vars[key]);
  });
}

interface ShellRunResult {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  output: string;
}

export function runShellCommand(
  command: string,
  cwd: string,
  timeoutMs: number,
  extraEnv: Record<string, string> = {},
): Promise<ShellRunResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const chunks: string[] = [];
    let timedOut = false;

    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const append = (buf: Buffer) => {
      chunks.push(buf.toString("utf8"));
      // Keep bounded memory if an agent is verbose
      if (chunks.length > 500) {
        chunks.splice(0, chunks.length - 250);
      }
    };

    child.stdout?.on("data", append);
    child.stderr?.on("data", append);

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        timedOut,
        durationMs: Date.now() - start,
        output: chunks.join(""),
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        timedOut,
        durationMs: Date.now() - start,
        output: chunks.join("") + `\n${err.message}`,
      });
    });
  });
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {
    // Best-effort cleanup
  }
}

function tailOutput(text: string, maxChars = 2000): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return "…\n" + trimmed.slice(trimmed.length - maxChars);
}

export async function runCaseOnArm(
  loaded: LoadedCase,
  arm: ArmSpec,
  options: RunOptions,
): Promise<CaseRunResult> {
  const startedAt = Date.now();
  const m = loaded.manifest;
  const safeCase = loaded.id.replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeArm = arm.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), `commitbench-${safeCase}-${safeArm}-`));
  const workspaceDir = path.join(tmpRoot, "repo");
  const promptFilePath = path.join(tmpRoot, "prompt.md");

  let keepThis = options.keepWorkspaces;

  try {
    options.onProgress?.(`[${arm.name}] ${loaded.name}: cloning & checking out ${m.commit}^`);
    await cloneRepo(m.repo, workspaceDir);
    await checkoutCommit(workspaceDir, `${m.commit}^`);

    if (m.clear && m.clear.length > 0) {
      await clearPaths(workspaceDir, m.clear);
    }

    // Resolve prompt text (either inline or extracted from prompt_file at `commit`).
    let promptText = m.prompt ?? "";
    if (m.prompt_file) {
      const fileBuf = await readFileAtCommit(workspaceDir, m.commit, m.prompt_file);
      const fileText = fileBuf.toString("utf8");
      promptText = promptText ? `${promptText}\n\n${fileText}` : fileText;
    }
    writeFileSync(promptFilePath, promptText, "utf8");

    // Capture the clean pre-agent HEAD SHA so our diff reflects only agent work.
    const baseRev = (await runGit(["rev-parse", "HEAD"], workspaceDir)).stdout.trim();

    if (m.setup_command) {
      options.onProgress?.(`[${arm.name}] ${loaded.name}: running setup_command`);
      const setup = await runShellCommand(
        m.setup_command,
        workspaceDir,
        options.testTimeoutSeconds * 1000,
      );
      if (setup.timedOut || setup.exitCode !== 0) {
        return {
          caseId: loaded.id,
          caseName: loaded.name,
          arm: arm.name,
          status: "SETUP_ERROR",
          passed: false,
          agentExitCode: null,
          testExitCode: null,
          agentDurationMs: 0,
          testDurationMs: 0,
          totalDurationMs: Date.now() - startedAt,
          diff: { filesChanged: 0, insertions: 0, deletions: 0, changedPaths: [] },
          touchedHiddenTests: [],
          workspacePath: keepThis ? workspaceDir : undefined,
          error: setup.timedOut
            ? `setup_command timed out after ${options.testTimeoutSeconds}s`
            : `setup_command exited with code ${setup.exitCode}`,
          agentOutputTail: tailOutput(setup.output),
        };
      }
    }

    // Invoke coding agent
    const templateVars: Record<string, string> = {
      workspace: workspaceDir,
      prompt: promptText,
      prompt_file: promptFilePath,
      case: loaded.id,
      commit: m.commit,
    };
    const expandedCmd = expandCommandTemplate(arm.command, templateVars);
    const envVars: Record<string, string> = {
      COMMITBENCH_WORKSPACE: workspaceDir,
      COMMITBENCH_PROMPT: promptText,
      COMMITBENCH_PROMPT_FILE: promptFilePath,
      COMMITBENCH_CASE: loaded.id,
      COMMITBENCH_COMMIT: m.commit,
    };

    options.onProgress?.(`[${arm.name}] ${loaded.name}: running agent`);
    const agentRun = await runShellCommand(
      expandedCmd,
      workspaceDir,
      options.timeoutSeconds * 1000,
      envVars,
    );

    const diff = await collectDiffStats(workspaceDir, baseRev);
    const hiddenNormalized = new Set(m.hidden_tests.map(toGitPath));
    const touchedHiddenTests = diff.changedPaths.filter((p) => hiddenNormalized.has(p));

    if (agentRun.timedOut) {
      return {
        caseId: loaded.id,
        caseName: loaded.name,
        arm: arm.name,
        status: "TIMEOUT",
        passed: false,
        agentExitCode: agentRun.exitCode,
        testExitCode: null,
        agentDurationMs: agentRun.durationMs,
        testDurationMs: 0,
        totalDurationMs: Date.now() - startedAt,
        diff,
        touchedHiddenTests,
        workspacePath: keepThis ? workspaceDir : undefined,
        error: `Agent timed out after ${options.timeoutSeconds}s`,
        agentOutputTail: tailOutput(agentRun.output),
      };
    }

    // Overwrite every hidden test file verbatim from the shipped commit BEFORE grading.
    const hiddenRev = m.hidden_from || m.commit;
    for (const relPath of m.hidden_tests) {
      const content = await readFileAtCommit(workspaceDir, hiddenRev, relPath);
      const destPath = path.join(workspaceDir, relPath);
      mkdirSync(path.dirname(destPath), { recursive: true });
      writeFileSync(destPath, content);
    }

    options.onProgress?.(`[${arm.name}] ${loaded.name}: running hidden tests`);
    const testRun = await runShellCommand(
      m.test_command,
      workspaceDir,
      options.testTimeoutSeconds * 1000,
      envVars,
    );

    let status: CaseStatus;
    if (testRun.timedOut) {
      status = "TEST_TIMEOUT";
    } else if (testRun.exitCode === 0) {
      status = "PASS";
    } else if (agentRun.exitCode !== 0 && diff.filesChanged === 0) {
      status = "AGENT_ERROR";
    } else {
      status = "FAIL";
    }

    return {
      caseId: loaded.id,
      caseName: loaded.name,
      arm: arm.name,
      status,
      passed: status === "PASS",
      agentExitCode: agentRun.exitCode,
      testExitCode: testRun.exitCode,
      agentDurationMs: agentRun.durationMs,
      testDurationMs: testRun.durationMs,
      totalDurationMs: Date.now() - startedAt,
      diff,
      touchedHiddenTests,
      workspacePath: keepThis ? workspaceDir : undefined,
      error: testRun.timedOut
        ? `test_command timed out after ${options.testTimeoutSeconds}s`
        : undefined,
      agentOutputTail: tailOutput(agentRun.output),
      testOutputTail: tailOutput(testRun.output),
    };
  } catch (err) {
    return {
      caseId: loaded.id,
      caseName: loaded.name,
      arm: arm.name,
      status: "SETUP_ERROR",
      passed: false,
      agentExitCode: null,
      testExitCode: null,
      agentDurationMs: 0,
      testDurationMs: 0,
      totalDurationMs: Date.now() - startedAt,
      diff: { filesChanged: 0, insertions: 0, deletions: 0, changedPaths: [] },
      touchedHiddenTests: [],
      workspacePath: keepThis ? workspaceDir : undefined,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (!keepThis) {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
}
