import { describe, expect, it } from 'vitest'
import { shownMarks, typedMarks } from '../marks'

describe('shownMarks', () => {
  it('keeps beside its word a mark that goes apart from it', () => {
    expect(shownMarks('fr', 'Quoi ? « Oui » : 5 %')).toBe('Quoi\u00a0? «\u00a0Oui\u00a0»\u00a0: 5\u00a0%')
    expect(shownMarks('de', 'Zu 5 % : gut')).toBe('Zu 5\u00a0% : gut')
  })

  it('shows one apostrophe, whichever was typed', () => {
    expect(shownMarks('fr', "l'agent n’a rien d'autre")).toBe('l’agent n’a rien d’autre')
    expect(shownMarks('it', "Di' all'agente")).toBe('Di’ all’agente')
    expect(shownMarks('en', "the agents' work isn't lost")).toBe('the agents’ work isn’t lost')
    // Beside what is filled in, or beside a link or a piece of code, where a text of the guide ends or begins.
    expect(shownMarks('fr', "l'{{name}} de {{computer}}'")).toBe('l’{{name}} de {{computer}}’')
    expect([shownMarks('fr', "Passez de l'"), shownMarks('en', "'s value doesn't change")]).toEqual(['Passez de l’', '’s value doesn’t change'])
  })

  it('leaves a quotation as it is', () => {
    expect(shownMarks('en', "'specrails' is reserved, and so is 'core'. It isn't yours.")).toBe("'specrails' is reserved, and so is 'core'. It isn’t yours.")
  })
})

it('typedMarks gives back what the keyboard has', () => {
  const typed = "Qu'est-ce que l'agent a fait ?"
  expect(typedMarks(shownMarks('fr', typed))).toBe(typed)
})
