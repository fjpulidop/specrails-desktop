/**
 * The bundled RECORDING of a finished sample run, replayed when no AI provider
 * is ready: a marker, a time and a text per line; the text is looked up in the `onboarding` namespace by `key`.
 * Its times, files and tests are those of a real run of the first sample Spec.
 * Nothing here runs or bills anything, and the UI says so.
 */
interface RecordedLine {
  /** For React. */
  id: number
  /** Since the run began, in minutes and seconds. */
  time: string
  /** A check for something done, an arrow for a step. */
  marker: '✓' | '→'
  key: string
}

export const RECORDED_LINES: readonly RecordedLine[] = [
  { id: 1, time: '0:00', marker: '✓', key: 'setup' },
  { id: 2, time: '0:02', marker: '→', key: 'specPhase' },
  { id: 3, time: '0:16', marker: '→', key: 'implementPhase' },
  { id: 4, time: '0:19', marker: '✓', key: 'implementDone' },
  { id: 5, time: '0:21', marker: '→', key: 'testPhase' },
  { id: 6, time: '0:25', marker: '✓', key: 'testDone' },
  { id: 7, time: '0:25', marker: '→', key: 'reviewPhase' },
  { id: 8, time: '0:35', marker: '✓', key: 'shipped' },
]

/** Milliseconds between one line and the next. */
export const RECORDED_LINE_INTERVAL_MS = 900

/** The delivery the recorded run ends at (numbers are part of the recording). */
export const RECORDED_DELIVERY = {
  files: [
    { path: 'game.js', added: 5 },
    { path: 'index.html', added: 1 },
    { path: 'page.test.js', added: 27 },
    { path: 'style.css', added: 2 },
  ],
  tests: 9,
} as const
