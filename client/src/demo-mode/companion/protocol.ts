/** What travels between the demo and the phone beside it, through the page that frames both. */
export interface PhoneFrame { type: string; id?: unknown; method?: string; path?: string; body?: unknown }
export interface CompanionDoor {
  /** A frame the phone sent. */
  receive(frame: PhoneFrame): void
  close(): void
}
export type OpenCompanionDoor = (send: (frame: PhoneFrame) => void) => CompanionDoor
