# Manifest & Schema Reference

Reference for `manifest.json`, `arms.json`, CLI exit codes, and JSON reports produced by **Sentiri CommitBench**.

---

## `manifest.json`

Placed at `<cases-dir>/<case-id>/manifest.json`.

```json
{
  "name": "Fix parser trailing commas",
  "repo": "/path/to/repo",
  "commit": "9ab2b50bc2ceca42b4a225aef7b9669d3c88c4f7",
  "prompt": "Allow trailing commas in JSON5-style object literals.",
  "prompt_file": null,
  "clear": ["docs/notes/trailing-commas.md"],
  "hidden_tests": ["test/parser.test.ts"],
  "hidden_from": null,
  "setup_command": "npm ci --silent",
  "test_command": "node --test test/parser.test.ts"
}
```

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | No | Human-readable label shown in scoreboards. Defaults to the folder name. |
| `repo` | `string` | Yes | Local path or git clone URL. Source repository is never modified. |
| `commit` | `string` | Yes | Full or short commit SHA (or ref) of the shipped change. Clone starts at `<commit>^`. |
| `prompt` | `string` | Conditional | Inline brief passed to the agent. At least one of `prompt` or `prompt_file` is required. |
| `prompt_file` | `string` | Conditional | Repo-relative path read from `git show <commit>:<prompt_file>`. Combined with `prompt` if both are set. |
| `clear` | `string[]` | No | Repo-relative paths removed via `git rm -rf` in the clone before the agent starts. |
| `hidden_tests` | `string[]` | Yes | Non-empty list of repo-relative test file paths overwritten from `hidden_from ?? commit` after the agent exits. |
| `hidden_from` | `string \| null` | No | Alternate commit SHA to read `hidden_tests` from (e.g., a later commit that added review regression tests). |
| `setup_command` | `string \| null` | No | Shell command run in the clone before invoking the agent. |
| `test_command` | `string` | Yes | Shell command run in the clone after overwriting `hidden_tests`. Exit code `0` marks the run `PASS`. |

---

## `arms.json` (`--arms-file`)

```json
[
  {
    "name": "qwen35-q4",
    "command": "opencode run --model ollama/qwen3.5:35b-q4 --prompt {prompt}"
  },
  {
    "name": "qwen35-q8",
    "command": "opencode run --model ollama/qwen3.5:35b-q8 --prompt {prompt}"
  }
]
```

---

## Case Run Statuses

| Status | Meaning |
| --- | --- |
| `PASS` | Hidden tests restored and `test_command` exited with code `0`. |
| `FAIL` | Agent completed, hidden tests restored, and `test_command` exited non-zero. |
| `TIMEOUT` | Agent exceeded `--timeout` and its process tree was terminated. |
| `TEST_TIMEOUT` | `test_command` exceeded `--test-timeout`. |
| `AGENT_ERROR` | Agent exited non-zero without changing any files and `test_command` failed. |
| `SETUP_ERROR` | Git clone/checkout, `clear`, or `setup_command` failed before grading. |

---

## CLI Exit Codes

| Command | Exit `0` | Exit `1` |
| --- | --- | --- |
| `validate` | All cases valid (warnings allowed) | One or more validation errors, or no cases found |
| `run` | Every `(case, arm)` passed | At least one `(case, arm)` failed/errored/timed out |
| `diff` | Zero `REGRESSED` rows | One or more `REGRESSED` rows |
| `init` | Sample manifest created | Filesystem error |

---

## JSON Report Schema (`schemaVersion: 1`)

```json
{
  "schemaVersion": 1,
  "vendor": "Sentiri Labs",
  "tool": "sentiri-commitbench",
  "createdAt": "2026-11-28T00:00:00.000Z",
  "casesDir": "./cases",
  "arms": [{ "name": "qwen35", "command": "..." }],
  "results": [
    {
      "caseId": "fix-add",
      "caseName": "Fix add()",
      "arm": "qwen35",
      "status": "PASS",
      "passed": true,
      "agentExitCode": 0,
      "testExitCode": 0,
      "agentDurationMs": 14200,
      "testDurationMs": 810,
      "totalDurationMs": 15450,
      "diff": {
        "filesChanged": 1,
        "insertions": 2,
        "deletions": 2,
        "changedPaths": ["src/math.ts"]
      },
      "touchedHiddenTests": []
    }
  ]
}
```
