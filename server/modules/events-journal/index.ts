// Public API of the event journal. The SQLite store is wired by `runtime.ts`.
export {
  JOURNAL_REF_KINDS,
  JOURNAL_RETENTION,
  classifyMessage,
  refKey,
  journalRefOf,
  signatureOf,
  type Attention,
  type JournalData,
  type JournalDraft,
  type JournalEvent,
  type JournalRef,
  type JournalRefKind,
  type RetentionPolicy,
} from './domain'
export type { JournalFilter, JournalStore } from './ports'
export { createEventJournal, type BusLike, type EventJournal } from './application'
export { eventJournalFor, startEventJournal, stopEventJournal } from './runtime'
