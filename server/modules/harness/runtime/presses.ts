/**
 * The presses that agreed to something in a project, each by the name whoever sent it gave it. A phone that never heard
 * the answer sends the same press again, maybe hours later and after it was taken back: that is not another yes.
 */
import { readNotes, writeNotes } from './spec-workspace'

const NOTES = 'presses'
/** Far more than anybody gives while a phone is out of reach. */
const LAST = 200

export const wasPressed = (projectHome: string, press: string): boolean => readNotes<string>(projectHome, NOTES).includes(press)
export function notePress(projectHome: string, press: string | undefined): void {
  if (press && !wasPressed(projectHome, press)) writeNotes(projectHome, NOTES, [...readNotes<string>(projectHome, NOTES), press].slice(-LAST))
}
