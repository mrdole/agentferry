# Security

agentferry runs programs on your machine (tmux, claude, code) and reads Claude Code's and VS Code's local
state, so bugs here can matter. Thanks for reporting them.

## Reporting

Please **don't open a public issue** for a security problem. Use GitHub's private reporting instead:
[Report a vulnerability](https://github.com/mrdole/agentferry/security/advisories/new). Include what you ran, what
happened, and the agentferry version (`agentferry --version`). You should get an answer within a week.

## Supported versions

Only the latest release gets fixes. 0.5.0 has a known issue (a folder's `.vscode/settings.json` could choose the
program the extension runs); update to 0.5.1 or later.

## What agentferry does and doesn't do

- The extension runs only the agentferry bundled with it, or the program named in `agentferry.path` in your
  **user** settings. Folder settings and untrusted folders can't change it.
- Commands are started with argument lists, not shell strings. The one command line tmux runs through a shell
  quotes the session name and only accepts session ids in the form Claude Code writes.
- It never writes VS Code's `state.vscdb` and opens it read-only.
- No network calls of its own: moving to the cloud and back goes through the `claude` CLI.
- No dependencies at runtime beyond python3, bash, tmux and jq.

## Releases

Each release's `.vsix` is built by GitHub Actions from the tagged commit, with a build provenance attestation.
Check a download with `gh attestation verify agentferry-<version>.vsix -R mrdole/agentferry`.
