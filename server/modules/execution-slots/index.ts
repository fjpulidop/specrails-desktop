// Public API of the execution-slots capability: the pure rules and the use cases.
// The filesystem and Core adapters, the HTTP routes and the runtime service are
// wired at the composition root through their own subpaths.
export {
  EXECUTION_SLOT_CAPACITY_MAX,
  EXECUTION_SLOT_CLASSES_MAX,
  HEAVY_SLOT_PRESET,
  SLOT_ENV,
  SLOT_PERSONA_LINE,
  SlotReleaseError,
  parseExecutionSlotsSetting,
  parseSlotReleaseRequest,
  shimCommands,
  slotDeclarations,
  slotLabel,
  slotRoleNote,
  slotTurnNote,
  snapshotForProject,
  withSlotEnvironment,
  type ExecutionSlotClassSetting,
  type SlotClassView,
  type SlotReleaseRequest,
  type SlotsSnapshot,
} from './domain'
export { createExecutionSlotsUseCases, type ExecutionSlotsUseCases, type SlotReleasePreview, type SlotReleaseResult } from './application'
export type { RemovedSlotEntry, SlotStore, StaleSlotReleaser } from './ports'
