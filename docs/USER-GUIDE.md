# Sentiri CommitBench — User Guide

**Sentiri CommitBench** measures whether a model, quantization, prompt, or coding agent actually gets better on *your* repository — using real merged commits and real shipped tests instead of synthetic leaderboards or LLM judges.

---

## 1. Installation

### Run without installing (`npx`)
```bash
npx @sentirilabs/commitbench --help
```

### Install globally
```bash
npm install -g @sentirilabs/commitbench
sentiri-commitbench --version   # or: commitbench --version
```

### Run directly from a git clone (Node 22.6+ / 24 / 26)
```bash
git clone https://github.com/sentirilabs/commitbench.git
cd commitbench
node src/cli.ts --help
node --test test/*.test.ts
```

For Node 20 or publishing builds:
```bash
npm install
npm run build
node dist/cli.js --help
```

---

## 2. How a Benchmark Case Works

Every case lives in its own folder under your `--cases` directory and holds one `manifest.json`:

```text
cases/
  parser-trailing-commas/
    manifest.json
  retry-backoff-jitter/
    manifest.json
```

When `commitbench run` executes a case on an arm:

1. **Isolated clone:** Clones `repo` into a fresh temporary directory (your source repo is never modified). Local repos use `git clone --local` for speed.
2. **Parent checkout:** Checks out `<commit>^` (detached HEAD) so the workspace reflects the exact codebase *before* the fix/feature landed.
3. **Blind cleanup (`clear`):** Runs `git rm -rf` on any answer-leaking paths (postmortems, completed plans, changelogs) and commits the removal in the clone.
4. **Prompt preparation:** Builds the prompt from `prompt`, `prompt_file` (extracted byte-for-byte via `git show <commit>:<prompt_file>`), or both, and writes it to a temp `prompt.md`.
5. **Optional setup (`setup_command`):** Runs dependency restore / build prep if needed (e.g., `npm ci` or `dotnet restore`).
6. **Agent execution:** Runs the arm's command inside the cloned repo with a hard wall-clock timeout and process-tree kill.
7. **Diff capture:** Records `filesChanged`, `+insertions/-deletions`, and whether the agent edited any path in `hidden_tests`.
8. **Hidden-test overwrite:** Overwrites every path in `hidden_tests` **verbatim** from `hidden_from ?? commit`. Any edits the agent made to those test files are discarded and flagged in the report (`touchedHiddenTests`).
9. **Deterministic grading:** Runs `test_command`. Exit code `0` = `PASS`. No LLM judge anywhere.

---

## 3. Picking Good Historical Commits

The best benchmark cases come from real work you already accepted and merged:

* **One logical change per commit** (a clean bug fix, a small feature slice, or a squash-merged PR).
* **Self-contained unit/integration tests** that can run offline in seconds or a couple of minutes.
* **Later review-fix tests are gold:** If a code review caught an edge case in a follow-up commit and added a regression test, set `"hidden_from": "<followup-commit-sha>"` so the benchmark grades against the final hardened tests.
* **Keep the run blind:** If your repo commits design docs, PR notes, or completed plan files *before* the implementation commit, list them in `"clear"` so the agent can't read the answer off disk.

Always run `validate` after adding or editing cases:

```bash
commitbench validate --cases ./cases
```

`validate` checks that every commit, parent commit, `prompt_file`, and `hidden_tests` path exists in git before you spend tokens on a run.

---

## 4. Configuring Arms (Agents, Models, Quants)

An **arm** is a named shell command template. Pass arms inline with `--arm "name=command"` or in a JSON file with `--arms-file arms.json`.

### Available placeholders & environment variables

Every placeholder is automatically shell-quoted:

| Placeholder | Environment Variable | Value |
| --- | --- | --- |
| `{workspace}` | `COMMITBENCH_WORKSPACE` | Absolute path to the cloned repo |
| `{prompt}` | `COMMITBENCH_PROMPT` | Full resolved prompt text |
| `{prompt_file}` | `COMMITBENCH_PROMPT_FILE` | Path to a file containing the prompt |
| `{case}` | `COMMITBENCH_CASE` | Case folder ID |
| `{commit}` | `COMMITBENCH_COMMIT` | Shipped commit SHA from manifest |

### Recipes for popular coding agents

```bash
# OpenCode against local Ollama / llama-server
--arm "qwen35-q4=opencode run --model ollama/qwen3.5:35b-q4 --prompt {prompt}"

# Aider reading prompt from file
--arm "aider-local=aider --yes --no-auto-commits --model ollama_chat/qwen3-coder:30b --message-file {prompt_file}"

# Claude Code
--arm "claude=claude -p {prompt}"

# Codex CLI
--arm "codex=codex exec {prompt}"

# Sentiri Code
--arm "sentiri-local=sentiri-code run --profile local --prompt-file {prompt_file}"

# Any custom wrapper script
--arm "my-harness=node /path/to/run-agent.mjs"
```

Using an arms file (`--arms-file examples/arms.example.json`) is cleaner once you compare 3+ models or want version-controlled configs.

---

## 5. Comparing Runs & Tracking Regressions

Save JSON output on every run:

```bash
commitbench run --cases ./cases --arms-file ./arms.json \
  --json results/2026-11-28-baseline.json \
  --markdown results/2026-11-28-baseline.md
```

After changing a prompt, quant, server flag, or agent version, run again and diff:

```bash
commitbench diff results/2026-11-28-baseline.json results/2026-11-29-candidate.json
```

`commitbench diff` prints every `IMPROVED`, `REGRESSED`, `UNCHANGED`, `ADDED`, and `REMOVED` `(case, arm)` row along with agent time deltas, and exits with code `1` if any row regressed (useful in CI).

---

## 6. Inspecting Failures

Pass `--keep` to preserve temporary cloned workspaces on disk after a run:

```bash
commitbench run --cases ./cases --case parser-trailing-commas \
  --arm "qwen=..." --keep
```

Each result row in the JSON report will include `workspacePath`, `agentOutputTail`, `testOutputTail`, and `touchedHiddenTests` so you can inspect the exact diff and test failure.

---

## 7. Troubleshooting

* **`Parent commit '<sha>^' not found`** — You pointed `commit` at a repository's initial root commit, which has no parent. Pick a commit with a parent.
* **`SETUP_ERROR`** — Either git clone/checkout failed or `setup_command` returned a non-zero exit code. Check `error` and `agentOutputTail` in the JSON output.
* **`TIMEOUT` vs `TEST_TIMEOUT`** — `TIMEOUT` means the coding agent hit `--timeout` (default 600s); `TEST_TIMEOUT` means `test_command` hit `--test-timeout` (default 300s).
* **Notes say `overwrote agent edits to N hidden test(s)`** — The agent modified a test file listed in `hidden_tests`. CommitBench restored the shipped version before grading so the result reflects real code behavior.

---

_Sentiri CommitBench · [Sentiri Labs](https://sentirilabs.com) · [tools@sentirilabs.com](mailto:tools@sentirilabs.com)_
