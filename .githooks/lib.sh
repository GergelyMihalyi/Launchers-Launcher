#!/usr/bin/env bash
# Shared part of the git hooks. Enabled automatically on every `npm install`
# (package.json `prepare`), or manually with `npm run setup-hooks`
# (= git config core.hooksPath .githooks). Emergency bypass: `git commit --no-verify`.

# The tests need the package.json `engines.node` major (the hooks run from the repo root). The agent shell / nvm default node
# may be older, so the system ones come first; the last resort is Electron's own Node (`npm run test:electron` — always there
# after `npm install`, also on a machine whose distro Node is older). Every candidate runs with ELECTRON_RUN_AS_NODE=1, which a
# real Node ignores.
node_major_required() {
    sed -n 's/.*"node"[[:space:]]*:[[:space:]]*">=\([0-9]*\).*/\1/p' package.json | head -1
}

pick_node() {
    local cand major need
    need="$(node_major_required)"
    [ -n "$need" ] || need=24
    for cand in /usr/bin/node "/usr/bin/node-$need" "$(command -v node 2>/dev/null)" \
            "$HOME/.local/share/launchers-launcher/node/bin/node" node_modules/electron/dist/electron; do
        [ -n "$cand" ] && [ -x "$cand" ] || continue
        major=$(ELECTRON_RUN_AS_NODE=1 "$cand" -p 'process.versions.node.split(".")[0]' 2>/dev/null) || continue
        if [ "$major" -ge "$need" ]; then
            printf '%s\n' "$cand"
            return 0
        fi
    done
    return 1
}

run_tests() {
    local node
    if ! node=$(pick_node); then
        echo "[hook] no Node >= $(node_major_required) (not even Electron's) — the tests are skipped" >&2
        return 0
    fi
    # The TAP reporter: the hooks grep its `not ok` / `# pass|fail` lines (Node >= 24 prints the spec report even into a pipe).
    ELECTRON_RUN_AS_NODE=1 "$node" --test --test-reporter=tap --require ./test/helpers/setup.js "$@"
}
