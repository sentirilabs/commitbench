#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadCases, validateCase } from "./manifest.ts";
import { diffReports, renderDiffMarkdown, renderMarkdownScoreboard } from "./report.ts";
import { parseArmSpec, runCaseOnArm } from "./runner.ts";
import type { ArmSpec, BenchmarkReport, CaseRunResult } from "./types.ts";

const require = createRequire(import.meta.url);
const { version: VERSION } = require("../package.json") as { version: string };

const HELP = `Sentiri CommitBench v${VERSION} — Sentiri Labs (https://sentirilabs.com)
Agent-agnostic BYO-repo benchmark runner: replay your own merged git commits
against hidden shipped tests — no judge LLM required.

USAGE
  sentiri-commitbench run --cases <dir> --arm <name=cmd> [--arm ...] [options]
  sentiri-commitbench validate --cases <dir>
  sentiri-commitbench diff <baseline.json> <candidate.json>
  sentiri-commitbench init [dir]
  (alias: commitbench)

RUN OPTIONS
  --cases <dir>          Directory of case folders containing manifest.json (default: ./cases)
  --arm <name=cmd>       Repeatable arm command template. Supports {workspace}, {prompt},
                         {prompt_file}, {case}, {commit} and COMMITBENCH_* env vars.
  --arms-file <path>     JSON file containing an array of { "name", "command" } arm specs
  --case <id>            Run only matching case ID(s) (repeatable)
  --json <path>          Write machine-readable JSON report
  --markdown <path>      Write Markdown scoreboard report
  --timeout <sec>        Per-case agent timeout in seconds (default: 600)
  --test-timeout <sec>   Per-case test/setup timeout in seconds (default: 300)
  --keep                 Keep temp cloned workspaces for inspection
  --quiet                Suppress per-step progress logs

EXAMPLES
  commitbench validate --cases ./cases
  commitbench run --cases ./cases \\
    --arm "qwen35=opencode run --model ollama/qwen3.5:35b --prompt {prompt}" \\
    --arm "claude=claude -p {prompt}" \\
    --json results/run.json --markdown results/run.md
  commitbench diff results/before.json results/after.json

DOCS
  User Guide: https://github.com/sentirilabs/commitbench/blob/main/docs/USER-GUIDE.md
  Sentiri:    https://sentirilabs.com
  Contact:    tools@sentirilabs.com
`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    console.log(HELP);
    return;
  }
  if (argv[0] === "-v" || argv[0] === "--version") {
    console.log(`sentiri-commitbench ${VERSION}`);
    return;
  }

  const [subcommand, ...rest] = argv;
  switch (subcommand) {
    case "init":
      cmdInit(rest[0] ?? "cases");
      return;
    case "validate":
      await cmdValidate(rest);
      return;
    case "run":
      await cmdRun(rest);
      return;
    case "diff":
      cmdDiff(rest);
      return;
    default:
      console.error(`Unknown command: ${subcommand}\n`);
      console.error(HELP);
      process.exitCode = 1;
  }
}

function cmdInit(targetDir: string): void {
  const exampleDir = path.resolve(targetDir, "example-bugfix");
  mkdirSync(exampleDir, { recursive: true });
  const manifestPath = path.join(exampleDir, "manifest.json");
  const sample = {
    name: "Example bugfix replay",
    repo: "/absolute/path/to/your/repo",
    commit: "REPLACE_WITH_SHIPPED_COMMIT_SHA",
    prompt: "Describe the bug or feature brief here (or use prompt_file instead).",
    clear: [],
    hidden_tests: ["tests/example.test.ts"],
    hidden_from: null,
    test_command: "npm test",
    setup_command: null,
  };
  writeFileSync(manifestPath, JSON.stringify(sample, null, 2) + "\n", "utf8");
  console.log(`Created sample case manifest at ${manifestPath}`);
}

async function cmdValidate(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      cases: { type: "string", default: "cases" },
    },
  });

  const cases = loadCases(values.cases!);
  if (cases.length === 0) {
    console.error(`No cases found under ${path.resolve(values.cases!)}`);
    process.exitCode = 1;
    return;
  }

  let errorCount = 0;
  for (const c of cases) {
    const issues = await validateCase(c);
    if (issues.length === 0) {
      console.log(`OK   ${c.id} (${c.manifest.commit.slice(0, 10)})`);
    } else {
      for (const issue of issues) {
        const tag = issue.level === "error" ? "ERR " : "WARN";
        console.log(`${tag} ${issue.caseId}: ${issue.message}`);
        if (issue.level === "error") errorCount++;
      }
    }
  }

  if (errorCount > 0) {
    process.exitCode = 1;
  }
}

async function cmdRun(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      cases: { type: "string", default: "cases" },
      arm: { type: "string", multiple: true, default: [] },
      "arms-file": { type: "string" },
      case: { type: "string", multiple: true, default: [] },
      json: { type: "string" },
      markdown: { type: "string" },
      timeout: { type: "string", default: "600" },
      "test-timeout": { type: "string", default: "300" },
      keep: { type: "boolean", default: false },
      quiet: { type: "boolean", default: false },
    },
  });

  const arms: ArmSpec[] = (values.arm ?? []).map(parseArmSpec);
  if (values["arms-file"]) {
    const raw = JSON.parse(readFileSync(values["arms-file"], "utf8")) as ArmSpec[];
    if (!Array.isArray(raw)) {
      throw new Error(`--arms-file must contain a JSON array of { name, command } objects.`);
    }
    arms.push(...raw);
  }
  if (arms.length === 0) {
    throw new Error("Provide at least one --arm <name=command> or --arms-file <path>.");
  }

  let cases = loadCases(values.cases!);
  const filterIds = new Set(values.case ?? []);
  if (filterIds.size > 0) {
    cases = cases.filter((c) => filterIds.has(c.id));
  }
  if (cases.length === 0) {
    throw new Error(`No matching cases found under ${path.resolve(values.cases!)}.`);
  }

  const timeoutSeconds = Number.parseInt(values.timeout!, 10);
  const testTimeoutSeconds = Number.parseInt(values["test-timeout"]!, 10);

  const results: CaseRunResult[] = [];
  for (const loaded of cases) {
    for (const arm of arms) {
      const result = await runCaseOnArm(loaded, arm, {
        timeoutSeconds,
        testTimeoutSeconds,
        keepWorkspaces: Boolean(values.keep),
        onProgress: values.quiet ? undefined : (msg) => console.error(msg),
      });
      results.push(result);
    }
  }

  const report: BenchmarkReport = {
    schemaVersion: 1,
    vendor: "Sentiri Labs",
    tool: "sentiri-commitbench",
    createdAt: new Date().toISOString(),
    casesDir: values.cases!,
    arms,
    results,
  };

  const md = renderMarkdownScoreboard(report);
  console.log(md);

  if (values.json) {
    mkdirSync(path.dirname(path.resolve(values.json)), { recursive: true });
    writeFileSync(values.json, JSON.stringify(report, null, 2) + "\n", "utf8");
  }
  if (values.markdown) {
    mkdirSync(path.dirname(path.resolve(values.markdown)), { recursive: true });
    writeFileSync(values.markdown, md, "utf8");
  }

  if (results.some((r) => !r.passed)) {
    process.exitCode = 1;
  }
}

function cmdDiff(args: string[]): void {
  const [baselinePath, candidatePath] = args;
  if (!baselinePath || !candidatePath) {
    throw new Error("Usage: commitbench diff <baseline.json> <candidate.json>");
  }
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as BenchmarkReport;
  const candidate = JSON.parse(readFileSync(candidatePath, "utf8")) as BenchmarkReport;
  const rows = diffReports(baseline, candidate);
  console.log(renderDiffMarkdown(baselinePath, candidatePath, rows));
  if (rows.some((r) => r.delta === "REGRESSED")) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
