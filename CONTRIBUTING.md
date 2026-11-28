# Contributing to Sentiri CommitBench

Thank you for your interest in contributing to **Sentiri CommitBench**!

## Philosophy

- **Zero runtime dependencies.** Keep `dependencies` empty so the CLI remains fast, auditable, and usable offline.
- **Deterministic grading.** Never add an LLM judge to core grading paths.
- **Node native TypeScript.** Use erasable TypeScript syntax (`erasableSyntaxOnly: true`) so Node 22.6+ can run source and tests directly without a build step, while `npm run build` emits standard ESM JS for Node &ge; 20.

## Local Development

```bash
node --test test/*.test.ts
```

If you have TypeScript installed (`npm install`):

```bash
npm run typecheck
npm run build
npm test
```

## Pull Requests

1. Keep PRs focused and include a unit or integration test under `test/`.
2. Update `docs/` if you add or change any CLI flag or manifest field.
3. Make sure all tests pass on Node 22+ before opening a PR.
