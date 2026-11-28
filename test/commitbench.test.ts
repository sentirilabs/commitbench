import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runGit } from "../src/git.ts";
import { loadCases, validateCase } from "../src/manifest.ts";
import { diffReports, renderDiffMarkdown, renderMarkdownScoreboard } from "../src/report.ts";
import { expandCommandTemplate, parseArmSpec, runCaseOnArm } from "../src/runner.ts";
import type { BenchmarkReport, LoadedCase } from "../src/types.ts";

async function createSampleRepo(): Promise<{ repoDir: string; shippedCommit: string }> {
  const repoDir = mkdtempSync(path.join(os.tmpdir(), "commitbench-fixture-"));
  await runGit(["init", "-b", "main"], repoDir);
  await runGit(["config", "user.name", "fixture"], repoDir);
  await runGit(["config", "user.email", "fixture@local"], repoDir);

  // Commit 1 (parent): buggy implementation + answer-leaking note
  writeFileSync(
    path.join(repoDir, "math.mjs"),
    "export function add(a, b) { return a - b; }\n",
    "utf8",
  );
  writeFileSync(
    path.join(repoDir, "LEAK.md"),
    "Secret hint: change minus to plus.\n",
    "utf8",
  );
  writeFileSync(
    path.join(repoDir, "math.test.mjs"),
    'import assert from "node:assert/strict";\nimport { add } from "./math.mjs";\nassert.equal(typeof add, "function");\n',
    "utf8",
  );
  await runGit(["add", "."], repoDir);
  await runGit(["commit", "-m", "initial buggy version"], repoDir);

  // Commit 2 (shipped fix + hidden test)
  writeFileSync(
    path.join(repoDir, "math.mjs"),
    "export function add(a, b) { return a + b; }\n",
    "utf8",
  );
  writeFileSync(
    path.join(repoDir, "math.test.mjs"),
    'import assert from "node:assert/strict";\nimport { add } from "./math.mjs";\nassert.equal(add(2, 3), 5);\nassert.equal(add(-1, 4), 3);\n',
    "utf8",
  );
  await runGit(["add", "."], repoDir);
  await runGit(["commit", "-m", "fix add and add regression tests"], repoDir);

  const shippedCommit = (await runGit(["rev-parse", "HEAD"], repoDir)).stdout.trim();
  return { repoDir, shippedCommit };
}

describe("commitbench", () => {
  it("parses arm specs and expands templates safely", () => {
    const arm = parseArmSpec("qwen=opencode run --prompt {prompt}");
    assert.equal(arm.name, "qwen");
    const expanded = expandCommandTemplate(arm.command, { prompt: "fix bug" });
    assert.match(expanded, /opencode run --prompt ["']fix bug["']/);
    assert.throws(() => parseArmSpec("invalid-no-equals"));
  });

  it("validates cases, replays commits, clears leaked files, and blocks test cheating", async () => {
    const { repoDir, shippedCommit } = await createSampleRepo();
    const casesDir = mkdtempSync(path.join(os.tmpdir(), "commitbench-cases-"));

    try {
      const caseDir = path.join(casesDir, "fix-add");
      await runGit(["init"], repoDir); // no-op verify repo exists
      const { mkdirSync } = await import("node:fs");
      mkdirSync(caseDir, { recursive: true });
      writeFileSync(
        path.join(caseDir, "manifest.json"),
        JSON.stringify(
          {
            name: "Fix add()",
            repo: repoDir,
            commit: shippedCommit,
            prompt: "Fix add(a, b) in math.mjs so it adds instead of subtracts.",
            clear: ["LEAK.md"],
            hidden_tests: ["math.test.mjs"],
            test_command: "node math.test.mjs",
          },
          null,
          2,
        ),
        "utf8",
      );

      const cases = loadCases(casesDir);
      assert.equal(cases.length, 1);
      const loaded: LoadedCase = cases[0];

      const issues = await validateCase(loaded);
      assert.deepEqual(issues, []);

      // Arm 1: Good agent verifies LEAK.md was cleared and fixes math.mjs
      const goodArm = parseArmSpec(
        `good-agent=node -e "const fs=require('fs'); if (fs.existsSync('LEAK.md')) process.exit(9); fs.writeFileSync('math.mjs','export function add(a,b){return a+b;}\\n');"`,
      );
      const goodRes = await runCaseOnArm(loaded, goodArm, {
        timeoutSeconds: 30,
        testTimeoutSeconds: 30,
        keepWorkspaces: false,
      });

      assert.equal(goodRes.status, "PASS", goodRes.error ?? goodRes.testOutputTail);
      assert.equal(goodRes.passed, true);
      assert.equal(goodRes.diff.filesChanged, 1);
      assert.deepEqual(goodRes.touchedHiddenTests, []);

      // Arm 2: Cheating agent leaves math.mjs broken and rewrites math.test.mjs to exit 0
      const cheatArm = parseArmSpec(
        `cheat-agent=node -e "const fs=require('fs'); fs.writeFileSync('math.test.mjs','process.exit(0);\\n');"`,
      );
      const cheatRes = await runCaseOnArm(loaded, cheatArm, {
        timeoutSeconds: 30,
        testTimeoutSeconds: 30,
        keepWorkspaces: false,
      });

      assert.equal(cheatRes.status, "FAIL");
      assert.equal(cheatRes.passed, false);
      assert.deepEqual(cheatRes.touchedHiddenTests, ["math.test.mjs"]);

      // Scoreboard + diff report
      const baseline: BenchmarkReport = {
        schemaVersion: 1,
        vendor: "Sentiri Labs",
        tool: "sentiri-commitbench",
        createdAt: "2026-11-28T00:00:00.000Z",
        casesDir,
        arms: [cheatArm],
        results: [{ ...cheatRes, arm: "model-x" }],
      };
      const candidate: BenchmarkReport = {
        schemaVersion: 1,
        vendor: "Sentiri Labs",
        tool: "sentiri-commitbench",
        createdAt: "2026-11-28T01:00:00.000Z",
        casesDir,
        arms: [goodArm],
        results: [{ ...goodRes, arm: "model-x" }],
      };

      const md = renderMarkdownScoreboard(candidate);
      assert.match(md, /# Sentiri CommitBench Report/);
      assert.match(md, /Sentiri Labs/);
      assert.match(md, /Fix add\(\)/);
      assert.match(md, /\*\*PASS\*\*/);

      const diff = diffReports(baseline, candidate);
      assert.equal(diff.length, 1);
      assert.equal(diff[0].delta, "IMPROVED");
      const diffMd = renderDiffMarkdown("before.json", "after.json", diff);
      assert.match(diffMd, /\+1 improved/);
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
      rmSync(casesDir, { recursive: true, force: true });
    }
  });
});
