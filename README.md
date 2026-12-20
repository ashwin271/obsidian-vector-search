# Vector Search for Obsidian

Find notes by **meaning**, not just keywords, and see which notes are **related** to the one you're reading. Everything runs locally through [Ollama](https://ollama.com) or LM Studio, so your notes never leave your computer.

- **Search by meaning.** Ask "how do I bake bread" and find your sourdough note, even if it never says "bake".
- **Related notes panel.** A sidebar that always shows the notes closest to the one you have open. Works offline once your vault is indexed.
- **Link what belongs together.** Insert a link to a related note with one click, or drag it into your note. Turn on **Hide linked notes** to see only connections you haven't made yet.
- **Find similar to selection.** Select a passage and find notes that talk about the same thing.
- **Hands-off indexing.** Your vault is indexed in the background and kept up to date as you write. Only changed notes are re-processed.
- **Jumps to the right place.** Results show the matching passage and its section, and opening one scrolls straight to it. Hover for a page preview.
- **Filters.** Narrow any search with `path:` and `tag:`, the same way as Obsidian's own search.
- **Works with your setup.** Use Ollama, or any OpenAI-compatible server such as LM Studio or llama.cpp.

## Quick start

1. **Install Ollama** from [ollama.com/download](https://ollama.com/download) and start it.
2. **Install the plugin** from **Settings → Community plugins → Browse**, search for "Vector Search", then install and enable it.
3. **Open Settings → Vector Search.** If the embedding model isn't installed yet, select **Download model**.

That's it. Indexing starts on its own and progress shows in the status bar. A few hundred notes take a minute or two on a typical laptop.

> Prefer the terminal? `ollama pull nomic-embed-text` does the same as the **Download model** button.

## Using it

| To… | Do this |
| --- | --- |
| Search your vault by meaning | Select the 🔍 ribbon icon, or run **Vector Search: Search notes by meaning** |
| See notes related to the current one | Run **Vector Search: Open related notes** to open the sidebar panel |
| Find notes similar to some text | Select the text, then run **Vector Search: Find notes similar to selection** |
| Link a related note into the current one | Select the 🔗 button on a result (shown on hover), or drag the result into your note |
| See only notes you haven't linked yet | Select the link toggle at the top of the related notes panel |
| Check progress or re-index | Select the status bar item (bottom right) |

In search results, press <kbd>Enter</kbd> or click to open a note; <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>-click opens it in a new tab. With an empty search box, the search window shows notes related to the one you're reading.

All commands can be bound to hotkeys in **Settings → Hotkeys**.

### Search filters

Add filters anywhere in a search, in the search window or the panel:

| Filter | Finds notes… |
| --- | --- |
| `path:Projects` | whose path contains "Projects" |
| `path:"Work notes"` | in a path with spaces (use quotes) |
| `tag:#rust` | tagged `#rust`, including nested tags like `#rust/async` |
| `-path:Archive`, `-tag:#draft` | **without** that path or tag |

For example: `path:Projects docker setup` or `tag:#recipe -path:Archive quick dinner`.

## Settings

| Setting | What it does |
| --- | --- |
| **Embedding server** | **Ollama** (default), or **OpenAI-compatible** for LM Studio, llama.cpp, LocalAI, vLLM or a cloud service. |
| **Ollama URL** / **Server URL** | Where the server runs. Ollama: `http://localhost:11434`. LM Studio: `http://localhost:1234/v1`. |
| **API key** | Only for cloud services. Stored in Obsidian's Keychain, not in the plugin's settings file. |
| **Embedding model** | Lists the embedding models installed in Ollama. `nomic-embed-text` is the default and a good choice; `mxbai-embed-large` and `bge-m3` (multilingual) also work well. |
| **Index automatically** | Index on startup and when notes change. Turn off to only index when you ask. |
| **Excluded folders** | Folders to skip, such as templates or archives. |
| **Minimum similarity** | Hides weak matches. Lower it if you see too few results. |
| **Hide linked notes** | Show only related notes that aren't linked with the current note yet. |
| **Advanced** | How notes are split into passages. The defaults work well for most vaults. |

Changing the model or the advanced options requires rebuilding the index. The plugin tells you when that's needed.

### Using LM Studio or another server

1. In LM Studio, download an embedding model (for example *nomic-embed-text-v1.5*), load it, and start the local server.
2. In **Settings → Vector Search**, set **Embedding server** to **OpenAI-compatible** and **Server URL** to `http://localhost:1234/v1`.
3. Pick the model in **Embedding model**. The **Connection** row confirms when everything works.

## Troubleshooting

**"Can't reach Ollama"**: make sure Ollama is running (`ollama list` in a terminal should work). If it runs on another machine, set the URL in settings and start Ollama there with `OLLAMA_HOST=0.0.0.0`.

**"Model isn't installed"**: select **Download model** in settings, or run `ollama pull nomic-embed-text`.

**Few or no results**: lower **Minimum similarity** in settings. Short queries tend to score lower than full sentences.

**Something else**: open the developer console (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd>, or <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>I</kbd> on macOS), look for lines starting with `[Vector Search]`, and [open an issue](https://github.com/ashwin271/obsidian-vector-search/issues/new/choose).

## Privacy

The plugin talks only to the embedding server you configure, which is your own computer by default. It sends no telemetry.

If you point it at a **cloud service** (such as OpenAI), the text of your notes is sent to that service to be embedded, under that provider's terms. Use a local server (Ollama, LM Studio) to keep everything on your machine. The index is stored in `.obsidian/plugins/vector-search/index.json` inside your vault.

## Contributing

Contributions are welcome, from bug reports to pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up; it takes about five minutes.

## License

[MIT](LICENSE.md)
