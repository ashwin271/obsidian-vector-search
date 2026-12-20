# Agent guide

Instructions for AI coding agents working on this repo. Human contributors should start with [CONTRIBUTING.md](CONTRIBUTING.md); everything there applies here too.

## What this is

An Obsidian community plugin (id `vector-search`, published in the community directory) for semantic search and related notes, using a local Ollama (or OpenAI-compatible) server for embeddings. The goal is to be the simplest way to get local semantic search in Obsidian: zero configuration beyond installing Ollama.

## Commands

- `npm run check`: lint, tests and production build. Must pass before you finish.
- `npm test`: Vitest unit tests. `OLLAMA_URL=http://localhost:11434 npm test` also runs the live end-to-end test.
- `npm run dev`: watch build for manual testing in a vault.

## Architecture

- `src/main.ts` holds lifecycle and wiring only; feature logic lives elsewhere.
- `src/core/*` must not import `obsidian` at runtime (type-only imports are fine), so it stays unit-testable in Node.
- `src/indexer.ts` owns the `VectorIndex`: syncing with the vault by mtime, queueing file changes, persistence to `<plugin dir>/index.json`, and the `changed` event that the UI listens to.
- The UI (`src/ui/*`) uses built-in Obsidian components: `SuggestModal`, `FuzzySuggestModal`, `ItemView`, `SearchComponent`, `Menu`, and the declarative settings API (`getSettingDefinitions`, Obsidian 1.13+).

## Rules

- Follow the Obsidian [plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines) and [developer policies](https://docs.obsidian.md/Developer+policies). Lint uses `eslint-plugin-obsidianmd` (what the store scanner runs). Never disable its rules with comments.
- Use `requestUrl` for HTTP (wrapped in `OllamaClient` / `OpenAICompatibleClient`, both `EmbeddingProvider`s), never `fetch`: local servers reject CORS requests from `app://obsidian.md`.
- Store secrets in Obsidian's Keychain (`app.secretStorage`, settings `secret` control); never in `data.json`.
- Never build DOM with `innerHTML`. Use `createEl`/`createDiv`/`setText`.
- Register every listener with `registerEvent`/`registerDomEvent`/`register`. Don't detach leaves in `onunload`.
- Command IDs and the plugin `id` are public API: never rename them.
- Sentence case for all UI text. No "settings" in settings headings.
- Changing the stored index format requires bumping `INDEX_FORMAT_VERSION` (old indexes are then rebuilt automatically).
- Changing stored settings requires updating `migrateSettings` and its tests.
- Note user-facing changes in `CHANGELOG.md` under "Unreleased".
- Keep the bundle small. Avoid adding runtime dependencies.
