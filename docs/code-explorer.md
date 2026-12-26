# Exploring files and recorded changes

The Files workspace is a read-only way to move through a project's repositories, understand source files and look at changes Specrails recorded. It is a full page and also the mission's Files pane.

## Navigation

- **Files** shows every eligible file. The tree supports arrow keys, Home, End, Enter and Space, reveals the selected file and remembers open folders per repository.
- **Search** finds file names or literal text. A project with several repositories can search all of them or one; content search supports case sensitivity and a folder or file restriction. Results keep their repository and open the matching line.
- **Activity** lists recorded changes (additions, modifications, deletions) grouped by Spec. Open one to see its stored patch.

The repository selector, breadcrumbs and history keep file identity. Links use `repositoryId`, `path` and an optional `line`. The mission pane keeps its own history and can be resized or maximised; in a narrow pane an open file takes the full width.

## Reading and understanding

The reader offers syntax highlighting, line numbers, find in file, go to line, word wrap, Markdown preview and path copy. It never edits.

**File summaries** explain a file's purpose, responsibilities and visible contracts. Each shows the model, when it was made, whether it is still fresh and whether the source sent was partial. The source stays readable without a summary. Summaries count against the Code section's monthly limit (**Settings → Code**); regenerating asks first.

**Construction stories** tie the recorded changes of a file to the Specs behind them. A story with no evidence is refused; incomplete evidence is said.

## Recorded changes

**Current file** reads the registered checkout. **Recorded change** shows a patch captured by Specrails when the change was made. It can outlive the file, but it is not a full snapshot and cannot rebuild what it left out. Missing and truncated patches say so; the diff viewer shows at most 2,000 lines or 256,000 characters. Only recorded changes are attributed to Specrails; other local edits are never guessed at.

The Activity list and construction stories read changes recorded by earlier versions of the build flow. Building a Spec today does not add new entries; its changes are in the Spec's own checkout and pull request.

## Limits

Reads are scoped to project, repository and file; an abandoned read is cancelled and a late answer never replaces a newer selection. A search in a Git repository looks at every file Git does not ignore and says how many lines there are in all; a folder without Git is searched within a limit. Tree and search limits are shown rather than passed off as complete. Tree pages share a snapshot kept for two minutes; an expired page asks for a refresh. Activity pages 50 records at a time (at most 100 per request) within a 2,000-row, 2-second scan, and the list keeps at most 1,000. Excluded paths, Git ignore rules and repository boundaries are respected; an unavailable repository gives an incomplete result, which never proves that nothing matches.

## API

- `GET /api/projects/:projectId/code/activity` and `GET /api/projects/:projectId/repositories/:repositoryId/code/activity`, with `repositoryId`, `ticketId`, `limit`, `cursor`. Answer: `{ entries, nextCursor, truncated, warnings? }`.
- Repository `/code/find`, `/code/search` and project `/code/discover`. With `at=build` they look at what a build starts from, which the folder may be behind; `/code/file` and `/code/tree` too. A search takes the text as it is; when no line has it, a text written as a pattern is looked for by its parts (`one|other`), a mark with its backslash (`save\(`) as that mark. With `regex=true` it is a regular expression, which Git reads, and the answer says `regex: true`; without that, it was looked for as text (a folder without Git, or no regular expression at all).
- MCP: `specrails_integrations` code reads.
