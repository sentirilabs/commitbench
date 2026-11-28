# Security Policy

## Reporting a Vulnerability

If you discover a security issue in **Sentiri CommitBench** (for example, shell-quoting bugs, path traversal outside the cloned workspace, or unintended modifications to source repositories), please report it privately to:

- Email: `tools@sentirilabs.com`
- Subject: `[Security] Sentiri CommitBench`

Please include reproduction steps and your OS / Node.js version. We will acknowledge reports within 72 hours.

## Safety Model

- `commitbench` executes user-configured `--arm`, `setup_command`, and `test_command` commands locally in temporary git clones. Treat untrusted `manifest.json` files and untrusted repositories the same way you would treat arbitrary shell scripts — run them inside a container or sandboxed VM if evaluating untrusted code.
