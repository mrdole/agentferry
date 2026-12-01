# agentferry: notes for Claude sessions

Docker-style control of Claude Code sessions on one Linux machine (`bin/agentferry`, Python stdlib) plus `bin/agentferry-handoff` (bash).
README.md explains how it works; `man/man1/*.1` are the user docs.

## Workflow: branches and pull requests (the maintainer's rule)
- Never commit to `main` directly. Every feature or fix goes on its own branch (`feat/<short-name>`,
  `fix/<short-name>`, `docs/<short-name>`), pushed to GitHub (`mrdole/agentferry`, public), merged through a pull request.
- Open the PR with `gh pr create` (title = what changes, body = why + how it was tested). the maintainer merges it;
  don't merge your own PR unless he says so in this session.
- Keep one PR to one change. Update the man page, README and `--help` text in the same PR as the behaviour.
- Before pushing: `make check` passes, and the commands you touched were actually run (say which ones you could
  not run because they start or stop real sessions).
- After a merge: `git switch main && git pull`, then `make install` only if the maintainer asks (it replaces ~/.local/bin/agentferry).
- Bump `__version__` in bin/agentferry and `HANDOFF_VERSION` in bin/agentferry-handoff for user-visible changes (semver), with a
  line in the PR body.

## Checks
- `make check`: syntax of both scripts + completion, man page lint (groff -ww), versions, and the unit tests:
  `tests/test_cli.py` (fake home, stand-in tmux/claude/code on PATH; hostile session names) and
  `tests/extension-config.test.js` (extension with a faked vscode API). Add a test with every behaviour change.
- `tests/vscode/`: the extension in a real VS Code (`npm ci && npm test`; CI runs it under xvfb on 1.90 and stable).
- CI (`.github/workflows/ci.yml`) also runs ruff (`ruff.toml`) and shellcheck. Actions are pinned by commit SHA.
- Read-only commands are safe to run any time: `agentferry ps`, `agentferry groups`, `agentferry logs`, `agentferry inspect`, `agentferry-handoff` (no args).
- `agentferry run`, `agentferry stop`, `agentferry-handoff phone|desk` start or stop real sessions: only with the maintainer's yes, and clean up after.

## Don'ts
- Never write VS Code's state.vscdb (it overwrites outside edits); groups are read-only here.
- No secrets, tokens or personal details in the repo.
- Releases: `make release` on a clean, pushed main pushes tag vX.Y.Z; `.github/workflows/release.yml` builds the
  .vsix from that commit, attests it (provenance) and publishes. Never upload a locally built .vsix.
