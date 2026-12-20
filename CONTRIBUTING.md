# Contributing

Thanks for helping improve Vector Search! Bug reports, ideas, docs fixes and code are all welcome.

- **Found a bug?** [Open an issue](https://github.com/ashwin271/obsidian-vector-search/issues/new/choose) using the bug template.
- **Have an idea?** Open a feature request. For larger changes, please discuss them in an issue before you start, so nobody's time is wasted.
- **Want to code?** Issues labelled `good first issue` are a good place to start.

## Development setup

You need [Node.js](https://nodejs.org) 20 or newer, and [Ollama](https://ollama.com) with an embedding model for trying things out:

```bash
ollama pull nomic-embed-text
```

Clone the repo and install dependencies:

```bash
git clone https://github.com/ashwin271/obsidian-vector-search.git
cd obsidian-vector-search
npm install
```

### Run it in Obsidian

Use a **separate test vault**, not your real one. Link the repo into the vault's plugin folder and start the watcher:

```bash
# macOS / Linux
ln -s "$(pwd)" /path/to/test-vault/.obsidian/plugins/vector-search
npm run dev
```

On Windows, use `mklink /D` from an administrator prompt instead of `ln -s`.

Enable **Vector Search** in **Settings → Community plugins**. `npm run dev` rebuilds `main.js` on every change. Reload the plugin to pick up changes; the [Hot Reload](https://github.com/pjeby/hot-reload) plugin automates this.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Rebuild on change (with source maps) |
| `npm run build` | Type-check and create a production `main.js` |
| `npm run lint` | ESLint with the official [`eslint-plugin-obsidianmd`](https://github.com/obsidianmd/eslint-plugin) rules, the same checks the community plugin scanner runs |
| `npm test` | Unit tests (Vitest) |
| `npm run check` | Lint, test and build: run this before opening a PR |

To also run the end-to-end test against a real Ollama server:

```bash
OLLAMA_URL=http://localhost:11434 npm test
```

## Project layout

```
src/
  main.ts            Plugin lifecycle: wires everything together
  commands.ts        Command palette entries
  settings.ts        Settings shape, defaults and migration from older versions
  indexer.ts         Keeps the index in sync with the vault; persistence
  core/              Pure logic with no Obsidian imports (easy to unit test)
    chunking.ts        Splitting notes into passages
    ollama-client.ts   Ollama HTTP API and the shared EmbeddingProvider interface
    openai-client.ts   OpenAI-compatible embeddings API (LM Studio, llama.cpp, …)
    query.ts           path:/tag: search filter parsing
    vector-index.ts    In-memory index, search, related notes, serialization
    vector-math.ts     Normalization, similarity, compact vector encoding
    model-prefixes.ts  Task prefixes for models like nomic-embed-text
  ui/                Modals, sidebar view, settings tab, status bar
tests/               Vitest tests; tests/mocks/obsidian.ts stubs the Obsidian API
```

Keep logic that doesn't need Obsidian in `src/core/` and add tests for it. Code in `src/ui/` is tested by hand in a test vault.

## Guidelines

- Follow the [Obsidian plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines). `npm run lint` catches most issues. Don't disable `obsidianmd/*` rules; the store scanner rejects that.
- Use sentence case for UI text ("Rebuild index", not "Rebuild Index").
- Never rename existing command IDs; users' hotkeys depend on them.
- Network requests go through `requestUrl` (via the clients in `src/core/`), never `fetch`, because local servers block browser requests from Obsidian (CORS).
- Secrets such as API keys belong in Obsidian's Keychain (`app.secretStorage`), never in `data.json`.
- Add user-facing changes to the "Unreleased" section of [CHANGELOG.md](CHANGELOG.md).
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org): `feat: …`, `fix: …`, `docs: …`, `chore: …`.

## Releasing (maintainers)

1. Move the "Unreleased" notes in `CHANGELOG.md` under a new version heading.
2. Run `npm version <x.y.z>`. This updates `package.json`, `manifest.json` and `versions.json`, commits, and creates a tag without a `v` prefix.
3. Run `git push --follow-tags`. The release workflow checks the build, then creates a **draft** GitHub release with `main.js`, `manifest.json` and `styles.css`, using the changelog notes.
4. Review the draft and publish it. Obsidian picks up the new version automatically.

If a release raises `minAppVersion`, update it in `manifest.json` **before** running `npm version`, so `versions.json` records it.
