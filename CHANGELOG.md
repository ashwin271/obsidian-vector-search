# Changelog

All notable changes to this plugin are documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

## 0.5.0

Make connections, not just find them.

### Added

- **Link from related notes**: insert a link to a related note at your cursor with one click, or drag a result into your note.
- **Hide linked notes**: related notes you've already linked (in either direction) are marked, and a toggle in the panel shows only notes you haven't connected yet.
- **Search filters**: narrow searches with `path:Folder`, `path:"Folder with spaces"`, `tag:#tag` (including nested tags), and `-path:` / `-tag:` to exclude.
- **OpenAI-compatible servers**: use LM Studio, llama.cpp, LocalAI, vLLM or a cloud embeddings API instead of Ollama. API keys are stored in Obsidian's Keychain.

### Changed

- **Better results for structured notes**: notes are split at headings, and each passage is embedded with its heading path ("Note › Section › Subsection"). Headings inside code blocks are ignored.
- Results show the section a match is in, and opening them jumps to it.
- Requires Obsidian 1.13.2 or newer (for Keychain support).

Upgrading rebuilds the index once, automatically.

## 0.4.0

A big usability release: the plugin now sets itself up, keeps itself up to date, and adds a related notes panel.

### Added

- **Related notes panel** in the sidebar. It shows the notes most similar to the one you have open and works offline once indexed. It also has a search box for searching the whole vault by meaning.
- **Automatic indexing** on startup and as you write. Only new or changed notes are embedded; renames don't trigger re-embedding.
- **Status bar item** with indexing progress and a menu to search, update, rebuild or cancel.
- **Download model** button in settings, so you no longer need the terminal to install the embedding model.
- **Embedding model picker** that lists the embedding models installed in Ollama.
- **Excluded folders**, to skip templates, archives and the like.
- **Find notes similar to selection** command.
- Search results show the matching passage and the note's folder. Opening a result scrolls to the passage; hovering shows a page preview.
- All settings are searchable from Obsidian's settings search.

### Changed

- **Better results**: uses the task prefixes that `nomic-embed-text` and `mxbai-embed-large` were trained with, and includes note titles when embedding.
- **Faster indexing**: passages are sent to Ollama in batches, and unchanged notes are skipped instead of re-embedding the whole vault.
- The index is stored about 4× smaller and loads faster.
- The ribbon icon now opens search instead of rebuilding the whole index.
- The search window is a standard Obsidian picker with keyboard navigation. With an empty query it shows notes related to the current one.
- The settings page is simpler: chunking options moved under **Advanced**, and internal timing options were removed.
- Excalidraw drawings are no longer indexed, and encoded data such as embedded base64 images is ignored. Both used to show up as noise in results.
- **Find notes similar to selection** leaves out the note the selection came from.
- Requires Obsidian 1.13 or newer.

### Fixed

- The plugin couldn't connect to Ollama on many systems because the browser blocked the request (CORS). Fixes [#2](https://github.com/ashwin271/obsidian-vector-search/issues/2) and [#8](https://github.com/ashwin271/obsidian-vector-search/issues/8).
- A trailing slash in the Ollama URL broke all requests.
- A model name without a tag (`nomic-embed-text` instead of `nomic-embed-text:latest`) was reported as missing.
- Editing several notes in quick succession only re-indexed the last one.
- Very long paragraphs were silently truncated by the model; they're now split into passages.
- Certain chunk size and overlap combinations could freeze Obsidian.
- YAML frontmatter is no longer embedded as note content.

Upgrading from 0.3.x rebuilds the index once, automatically.

## 0.3.0

- Index status, rebuild and clear controls in settings.
- Indexing can be canceled and no longer runs twice in parallel ([#4](https://github.com/ashwin271/obsidian-vector-search/issues/4)).
- Ollama errors are reported instead of failing silently ([#6](https://github.com/ashwin271/obsidian-vector-search/issues/6), [#7](https://github.com/ashwin271/obsidian-vector-search/issues/7)).
- Vectors are stored outside the settings file.

## 0.2.0

- Paragraph and character chunking.
- Automatic re-indexing when files change.

## 0.1.0

- Initial release: semantic search with Ollama embeddings.
