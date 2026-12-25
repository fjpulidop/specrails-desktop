/**
 * Bundled sample projects. The repository is embedded as source text (not a
 * Tauri resource) so it ships in the server bundle, the npm package and the
 * packaged sidecar with no extra resource path, env variable or file lookup.
 *
 * Keep the files free of backticks and `${`: they are template literals here.
 */
import type { SampleDefinition } from './domain'
import { SAMPLE_SPEC_TEXTS } from './sample-specs'

const LOGIC_JS = `// The rules of the game. They know nothing of the page, so they are easy to test.
const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
]

function winner(board) {
  for (const [a, b, c] of LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a]
  }
  return null
}

function isDraw(board) {
  return board.every(Boolean) && winner(board) === null
}

function nextPlayer(board) {
  const x = board.filter((cell) => cell === 'X').length
  const o = board.filter((cell) => cell === 'O').length
  return x <= o ? 'X' : 'O'
}

function play(board, index) {
  if (board[index] || winner(board)) return board
  const next = board.slice()
  next[index] = nextPlayer(board)
  return next
}

// The page loads this file as a script; the tests, as a module.
if (typeof module !== 'undefined') module.exports = { LINES, winner, isDraw, nextPlayer, play }
`

const GAME_JS = `// The page: draws the board and plays a move when a cell is pressed.
let board = Array(9).fill(null)

const boardEl = document.getElementById('board')
const statusEl = document.getElementById('status')

function statusText() {
  const won = winner(board)
  if (won) return 'Player ' + won + ' wins'
  if (isDraw(board)) return 'It is a draw'
  return 'Player ' + nextPlayer(board) + ' to move'
}

function render() {
  boardEl.innerHTML = ''
  board.forEach((cell, index) => {
    const button = document.createElement('button')
    button.className = 'cell'
    button.type = 'button'
    button.textContent = cell || ''
    button.setAttribute('aria-label', 'Cell ' + (index + 1))
    button.addEventListener('click', () => {
      board = play(board, index)
      render()
    })
    boardEl.appendChild(button)
  })
  statusEl.textContent = statusText()
}

render()
`

const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tic-tac-toe</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main>
      <h1>Tic-tac-toe</h1>
      <p id="status" role="status"></p>
      <div id="board" class="board"></div>
    </main>
    <script src="logic.js"></script>
    <script src="game.js"></script>
  </body>
</html>
`

const STYLE_CSS = `body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #14151f; color: #eceefa; }
main { text-align: center; }
.board { display: grid; grid-template-columns: repeat(3, 5.5rem); gap: 0.5rem; justify-content: center; }
.cell { height: 5.5rem; font-size: 2.25rem; border-radius: 0.5rem; border: 1px solid #3a3d55; background: #1d1f2e; color: inherit; cursor: pointer; }
.cell:hover { background: #262941; }
`

const LOGIC_TEST_JS = `const test = require('node:test')
const assert = require('node:assert/strict')
const { isDraw, nextPlayer, play, winner } = require('./logic.js')

test('X moves first and players alternate', () => {
  const empty = Array(9).fill(null)
  assert.equal(nextPlayer(empty), 'X')
  assert.equal(nextPlayer(play(empty, 0)), 'O')
})

test('a taken cell cannot be played again', () => {
  const once = play(Array(9).fill(null), 4)
  assert.deepEqual(play(once, 4), once)
})

test('three in a row wins and ends the game', () => {
  const board = ['X', 'X', 'X', 'O', 'O', null, null, null, null]
  assert.equal(winner(board), 'X')
  assert.deepEqual(play(board, 8), board)
})

test('a full board without a winner is a draw', () => {
  const board = ['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']
  assert.equal(winner(board), null)
  assert.equal(isDraw(board), true)
})
`

const OPEN_PAGE_JS = `// Opens index.html inside a test, with its scripts running and without a browser.
// It knows only what the page uses. When the page comes to use something else, add it here.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8')

class Element {
  constructor(tag, text = '') {
    Object.assign(this, { tag, text, className: '', children: [], attributes: {}, listeners: [] })
  }

  get textContent() { return this.text + this.children.map((child) => child.textContent).join('') }
  set textContent(text) { this.text = text; this.children = [] }

  set innerHTML(html) {
    if (html) throw new Error('open-page.js only knows how to empty an element')
    this.textContent = ''
  }

  setAttribute(name, value) { this.attributes[name] = value }
  appendChild(child) { this.children.push(child) }
  addEventListener(type, listener) { this.listeners.push({ type, listener }) }

  get name() { return this.attributes['aria-label'] ?? this.textContent }
  get everything() { return [this, ...this.children.flatMap((child) => child.everything)] }
}

exports.openPage = () => {
  const html = read('index.html')
  const byId = {}
  for (const [, tag, id, text] of html.matchAll(/<([a-z0-9]+)[^>]*? id="([^"]+)"[^>]*>([^<]*)/g)) byId[id] = new Element(tag, text)

  const document = { getElementById: (id) => byId[id] ?? null, createElement: (tag) => new Element(tag) }
  const window = vm.createContext({ document })
  for (const [, file] of html.matchAll(/<script src="([^"]+)"/g)) vm.runInContext(read(file), window, { filename: file })

  return {
    // What an element shows, by its id.
    text: (id) => byId[id].textContent,
    cells: () => byId.board.children.map((cell) => cell.textContent),
    // Presses a button by its name, as a person does.
    press(name) {
      const button = Object.values(byId).flatMap((element) => element.everything).find((element) => element.tag === 'button' && element.name === name)
      if (!button || button.hidden || button.disabled) throw new Error('There is no button to press called ' + name)
      for (const { type, listener } of button.listeners) if (type === 'click') listener()
    },
  }
}
`

const PAGE_TEST_JS = `const test = require('node:test')
const assert = require('node:assert/strict')
const { openPage } = require('./open-page.js')

test('the page opens with an empty board and X to move', () => {
  const page = openPage()
  assert.deepEqual(page.cells(), ['', '', '', '', '', '', '', '', ''])
  assert.equal(page.text('status'), 'Player X to move')
})

test('pressing the cells plays the game to its end', () => {
  const page = openPage()
  for (const cell of ['Cell 1', 'Cell 4', 'Cell 2', 'Cell 5', 'Cell 3']) page.press(cell)
  assert.deepEqual(page.cells(), ['X', 'X', 'X', 'O', 'O', '', '', '', ''])
  assert.equal(page.text('status'), 'Player X wins')
})
`

const PACKAGE_JSON = `{
  "name": "tic-tac-toe",
  "version": "1.0.0",
  "private": true,
  "description": "A tiny browser game used as the Specrails sample project.",
  "scripts": {
    "test": "node --test"
  }
}
`

const README_MD = `# Tic-tac-toe

A tiny browser game, bundled with Specrails Desktop as a sample project.

- Open \`index.html\` in a browser to play.
- \`logic.js\` holds the rules (pure functions); \`game.js\`, \`index.html\` and \`style.css\` draw the board.
- \`npm test\` runs the tests: \`logic.test.js\` for the rules and \`page.test.js\` for the page, which \`open-page.js\` opens without a browser.
`

const GITIGNORE = `node_modules/
.specrails/
.DS_Store
`

export const TIC_TAC_TOE: SampleDefinition = {
  id: 'tic-tac-toe',
  name: 'tic-tac-toe',
  commitMessage: 'Initial commit: tic-tac-toe sample',
  files: {
    'index.html': INDEX_HTML,
    'game.js': GAME_JS,
    'logic.js': LOGIC_JS,
    'logic.test.js': LOGIC_TEST_JS,
    'open-page.js': OPEN_PAGE_JS,
    'page.test.js': PAGE_TEST_JS,
    'style.css': STYLE_CSS,
    'package.json': PACKAGE_JSON,
    'README.md': README_MD,
    '.gitignore': GITIGNORE,
  },
  commands: ['npm test'],
  specs: [
    {
      key: 'restart-button', priority: 'high', labels: ['sample', 'ui'], small: true,
      places: [{ path: 'index.html' }, { path: 'game.js', symbol: 'render' }, { path: 'logic.js', symbol: 'nextPlayer' }, { path: 'open-page.js', symbol: 'openPage' }],
    },
    {
      key: 'winning-line', priority: 'medium', labels: ['sample', 'ui'], small: true, judged: 3,
      places: [{ path: 'logic.js', symbol: 'winner' }, { path: 'game.js', symbol: 'render' }, { path: 'style.css', symbol: '.cell' }, { path: 'open-page.js', symbol: 'openPage' }],
    },
    {
      key: 'scoreboard', priority: 'medium', labels: ['sample', 'ui'], small: false,
      places: [{ path: 'index.html' }, { path: 'game.js', symbol: 'render' }, { path: 'logic.js', symbol: 'isDraw' }, { path: 'open-page.js', symbol: 'openPage' }],
    },
  ],
  texts: SAMPLE_SPEC_TEXTS,
}

export const SAMPLE_CATALOG: readonly SampleDefinition[] = [TIC_TAC_TOE]
