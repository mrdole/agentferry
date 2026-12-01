# agentferry: install with `make install` (default PREFIX=~/.local, no sudo), or `sudo make install PREFIX=/usr/local`.
PREFIX  ?= $(HOME)/.local
DESTDIR ?=
BINDIR  := $(DESTDIR)$(PREFIX)/bin
MANDIR  := $(DESTDIR)$(PREFIX)/share/man/man1
COMPDIR := $(DESTDIR)$(PREFIX)/share/bash-completion/completions

BINS  := agentferry agentferry-handoff
MANS  := agentferry.1 agentferry-handoff.1

SHELL := /bin/bash
.PHONY: all check install install-ccr-alias uninstall vscode-tasks vsix vscode-ext release

all: check

check:
	python3 -c 'import ast,sys; ast.parse(open("bin/agentferry").read())'
	bash -n bin/agentferry-handoff
	bash -n completions/agentferry.bash
	python3 -c 'import json; json.load(open("contrib/vscode-user-tasks.json")); json.load(open("contrib/vscode/package.json"))'
	node --check contrib/vscode/extension.js
	node --test tests/extension-config.test.js
	python3 -m unittest discover -s tests
	python3 -c 'import ast; ast.parse(open("contrib/vscode/build-vsix.py").read())'
	@v=$$(sed -n 's/^__version__ = "\(.*\)"/\1/p' bin/agentferry); test "$$v" = "$(VERSION)" || { echo "check: bin/agentferry is $$v, extension is $(VERSION)"; exit 1; }
	@grep -q "^## $(VERSION) " contrib/vscode/CHANGELOG.md || { echo "check: no CHANGELOG entry for $(VERSION)"; exit 1; }
	@for m in $(MANS); do groff -man -ww -z man/man1/$$m || exit 1; done
	@echo "check: ok"

install: check
	install -Dm755 bin/agentferry         $(BINDIR)/agentferry
	install -Dm755 bin/agentferry-handoff $(BINDIR)/agentferry-handoff
	install -Dm644 man/man1/agentferry.1         $(MANDIR)/agentferry.1
	install -Dm644 man/man1/agentferry-handoff.1 $(MANDIR)/agentferry-handoff.1
	install -Dm644 completions/agentferry.bash $(COMPDIR)/agentferry
	ln -sf agentferry $(COMPDIR)/agentferry-handoff
	@echo "installed into $(DESTDIR)$(PREFIX) (open a new shell for tab completion)"

VSCODE_USER ?= $(HOME)/.config/Code/User

# VS Code user tasks (Terminal -> Run Task in every window). Copies only if you have no user tasks yet.
vscode-tasks:
	@if [ -e "$(VSCODE_USER)/tasks.json" ]; then \
	  echo "$(VSCODE_USER)/tasks.json exists: merge contrib/vscode-user-tasks.json into it by hand"; exit 1; \
	fi
	install -Dm644 contrib/vscode-user-tasks.json "$(VSCODE_USER)/tasks.json"
	@echo "VS Code user tasks installed: Terminal -> Run Task -> agentferry: ..."

VERSION := $(shell python3 -c 'import json; print(json.load(open("contrib/vscode/package.json"))["version"])')

# Old command names (ccr, handoff) as symlinks, for setups from before the rename. Not part of `install`.
install-ccr-alias: install
	ln -sf agentferry $(BINDIR)/ccr
	ln -sf agentferry-handoff $(BINDIR)/handoff
	ln -sf agentferry $(COMPDIR)/ccr

# The VS Code extension (contrib/vscode, bundles bin/agentferry + bin/agentferry-handoff).
vsix: check
	python3 contrib/vscode/build-vsix.py dist

# Build it and install it into this VS Code (removes the old ids from before the rename if present).
vscode-ext: vsix
	-@for old in local.ccr-vscode mrdole.ccr-vscode; do \
	  code --list-extensions | grep -qx $$old && code --uninstall-extension $$old; done; true
	code --install-extension dist/agentferry-$(VERSION).vsix --force
	@echo "installed: run Developer: Reload Window in each VS Code window"

# Publish a GitHub release v$(VERSION) with the .vsix. Needs a clean tree on main, pushed.
release: vsix
	@test "$$(git branch --show-current)" = main || { echo "release: switch to main first"; exit 1; }
	@git diff --quiet HEAD -- bin contrib man Makefile README.md LICENSE || { echo "release: commit first"; exit 1; }
	@git fetch -q origin main && test "$$(git rev-parse HEAD)" = "$$(git rev-parse origin/main)" || { echo "release: push main first"; exit 1; }
	gh release create v$(VERSION) dist/agentferry-$(VERSION).vsix --title "agentferry $(VERSION)" \
	  --notes-file <(sed -n '/^## $(VERSION)/,/^## /p' contrib/vscode/CHANGELOG.md | sed '1d;/^## /d')

uninstall:
	rm -f $(addprefix $(BINDIR)/,$(BINS)) $(addprefix $(MANDIR)/,$(MANS)) $(COMPDIR)/agentferry $(COMPDIR)/agentferry-handoff
