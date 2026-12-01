#!/usr/bin/env python3
"""Print the release notes for VERSION: its CHANGELOG section plus how to verify the download."""
import os
import sys
from pathlib import Path

v = sys.argv[1]
lines = Path(__file__).resolve().parent.parent.joinpath("contrib/vscode/CHANGELOG.md").read_text().splitlines()
out, on = [], False
for line in lines:
    if line.startswith("## "):
        if on:
            break
        on = line.startswith(f"## {v} ")
        continue
    if on:
        out.append(line)
if not out:
    sys.exit(f"no CHANGELOG section for {v}")
repo = os.environ.get("GITHUB_REPOSITORY", "mrdole/agentferry")
print("\n".join(out).strip())
print(f"\nVerify the download: `gh attestation verify agentferry-{v}.vsix -R {repo}` "
      "(and `sha256sum -c SHA256SUMS`).")
