<p align="center">
  <img src="./assets/banner.svg" alt="Sentiri CommitBench" width="100%" />
</p>

<p align="center">
  <strong>A <a href="https://sentirilabs.com">Sentiri Labs</a> open-source CLI</strong> ·
  Zero runtime dependencies · Node &ge; 20 · MIT License
</p>

---

Public coding leaderboards (SWE-bench, HumanEval, LiveCodeBench) are contaminated and rarely predict whether a new local model, quantization, or prompt actually works better **on your own codebase**.

**Sentiri CommitBench** (`sentiri-commitbench` / `commitbench`) turns your own git history into a repeatable, cheat-proof benchmark:

1. Clones your repo into an isolated temp workspace at `<commit>^` (the parent **before** your fix or feature existed).
2. Optionally removes answer-leaking files (`clear`) so the run stays genuinely blind.
3. Hands the brief or plan to **any** CLI coding agent across one or more `--arm` configurations.
4. **Overwrites `hidden_tests` verbatim from the shipped commit after the agent exits** — so an agent can never pass by weakening, skipping, or rewriting tests.
5. Runs your real `test_command` and produces a deterministic Markdown + JSON scoreboard (**zero judge LLM**).

## Quickstart

```bash
# 1. Scaffold a sample case manifest
npx @sentirilabs/commitbench init ./cases

# 2. Edit cases/example-bugfix/manifest.json to point at a real merged commit

# 3. Validate every manifest before spending tokens
npx @sentirilabs/commitbench validate --cases ./cases

# 4. Compare two local models / quants / agents side-by-side
npx @sentirilabs/commitbench run --cases ./cases \
  --arm "qwen35-q4=opencode run --model ollama/qwen3.5:35b-q4 --prompt {prompt}" \
  --arm "qwen35-q8=opencode run --model ollama/qwen3.5:35b-q8 --prompt {prompt}" \
  --json results/run.json \
  --markdown results/run.md

# 5. Diff two saved runs after changing a model, quant, or harness
npx @sentirilabs/commitbench diff results/before.json results/after.json
```

> **Install globally** to use `sentiri-commitbench` or `commitbench`:
> ```bash
> npm install -g @sentirilabs/commitbench
> ```
>
> **Run directly from source on Node 22.6+ / 24 / 26:**
> ```bash
> node src/cli.ts --help
> node --test test/*.test.ts
> ```

## Documentation

| Guide | What's inside |
| --- | --- |
| **[User Guide](./docs/USER-GUIDE.md)** | Picking great historical commits, keeping runs blind, wiring OpenCode / Claude Code / Aider / Codex / Sentiri Code, A/B diffing, troubleshooting |
| **[Manifest & Schema Reference](./docs/MANIFEST-REFERENCE.md)** | Complete reference for `manifest.json`, `arms.json`, template placeholders, env vars, exit codes, and JSON report schema |
| **[Examples](./examples/)** | Ready-to-copy [case manifest](./examples/case-manifest.example.json) and [arms config](./examples/arms.example.json) |
| **[Changelog](./CHANGELOG.md)** | Release history |
| **[Contributing](./CONTRIBUTING.md)** | Local dev workflow and PR guidelines |

## Companion Tool

Want to verify that your local `llama-server`, `vLLM`, or `Ollama` seat won't blow its KV cache, leak tool-call markup, or starve `<think>` budgets before running a benchmark? Try **[Sentiri SeatCheck](https://github.com/sentirilabs/seatcheck)**.

---

<p align="center">
  Built by <strong><a href="https://sentirilabs.com">Sentiri Labs</a></strong> ·
  <a href="https://x.com/SlipgateAU">@SlipgateAU</a> ·
  <a href="mailto:tools@sentirilabs.com">tools@sentirilabs.com</a> ·
  <a href="./LICENSE">MIT License</a>
</p>
