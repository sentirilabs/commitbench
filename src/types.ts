export interface CaseManifest {
  /** Optional display label; defaults to the case directory name. */
  name?: string;
  /** Local repository path or git URL. Source repo is never modified. */
  repo: string;
  /** Shipped commit containing the fix/feature and tests. Clone starts at commit^. */
  commit: string;
  /** Inline task prompt handed to the coding agent. */
  prompt?: string;
  /** Repo-relative path to a plan/spec file at `commit` (extracted via git show). */
  prompt_file?: string;
  /** Optional paths to `git rm` from the parent clone before running (keeps the run blind). */
  clear?: string[];
  /** Shipped test files overwritten from `hidden_from ?? commit` AFTER the agent exits. */
  hidden_tests: string[];
  /** Optional commit to read `hidden_tests` from (defaults to `commit`). */
  hidden_from?: string | null;
  /** Shell command executed in the workspace after overwriting hidden tests. */
  test_command: string;
  /** Optional shell command executed in the workspace before invoking the agent (e.g. install deps). */
  setup_command?: string | null;
}

export interface LoadedCase {
  id: string;
  name: string;
  dir: string;
  manifestPath: string;
  manifest: CaseManifest;
}

export interface ArmSpec {
  name: string;
  command: string;
}

export type CaseStatus =
  | "PASS"
  | "FAIL"
  | "TIMEOUT"
  | "AGENT_ERROR"
  | "SETUP_ERROR"
  | "TEST_TIMEOUT";

export interface DiffStats {
  filesChanged: number;
  insertions: number;
  deletions: number;
  changedPaths: string[];
}

export interface CaseRunResult {
  caseId: string;
  caseName: string;
  arm: string;
  status: CaseStatus;
  passed: boolean;
  agentExitCode: number | null;
  testExitCode: number | null;
  agentDurationMs: number;
  testDurationMs: number;
  totalDurationMs: number;
  diff: DiffStats;
  touchedHiddenTests: string[];
  workspacePath?: string;
  error?: string;
  agentOutputTail?: string;
  testOutputTail?: string;
}

export interface BenchmarkReport {
  schemaVersion: 1;
  vendor: "Sentiri Labs";
  tool: "sentiri-commitbench";
  createdAt: string;
  casesDir: string;
  arms: ArmSpec[];
  results: CaseRunResult[];
}

export interface ValidationIssue {
  caseId: string;
  level: "error" | "warn";
  message: string;
}
