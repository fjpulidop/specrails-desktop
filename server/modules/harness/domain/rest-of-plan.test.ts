import { describe, expect, it } from 'vitest'
import { linesLeft, linesTaken, maybeSaidTwice, restAsked, restStillLeft } from './rest-of-plan'

const LINES = ['Import them from a file.', 'Send the list by mail.', 'Merge the ones that are there twice.']

describe('what comes after an Intent, line by line', () => {
  it('keeps the number each line had when it was asked for, whatever has gone since', () => {
    expect(linesLeft(LINES, LINES).map(({ number }) => number)).toEqual([1, 2, 3])
    expect(linesLeft(LINES, [LINES[2]!])).toEqual([{ number: 3, text: LINES[2] }])
    expect(linesLeft(LINES)).toEqual([])
  })

  it('knows the lines a step is of by what it says, a number or their words, alone or several', () => {
    const left = linesLeft(LINES, LINES), taken = (...takes: unknown[]): number[] => linesTaken(left, takes, { sent: takes.length, asked: 3 }).map(({ number }) => number)
    expect(taken([1])).toEqual([1])
    expect(taken(2)).toEqual([2])
    expect(taken(['3'], [1, 2])).toEqual([1, 2, 3])
    expect(taken(['Send the list by mail.'])).toEqual([2])
    // Of a line that has gone already, or was never there, nothing is taken.
    expect(linesTaken(linesLeft(LINES, [LINES[1]!]), [[1]], { sent: 1, asked: 3 })).toEqual([])
    expect(taken([9])).toEqual([])
  })

  it('takes all of them for done when the steps say nothing and there are as many as lines', () => {
    const left = linesLeft(LINES, LINES)
    expect(linesTaken(left, [], { sent: 2, asked: 3 })).toEqual([])
    expect(linesTaken(left, [], { sent: 3, asked: 3 })).toEqual(left)
  })

  it('and when two of them say the same line: one of the two is of the line that nobody said', () => {
    const left = linesLeft(LINES, LINES)
    expect(linesTaken(left, [[1], [1], [3]], { sent: 3, asked: 3 })).toEqual(left)
    expect(linesTaken(left, [[1], [1]], { sent: 2, asked: 3 }).map(({ number }) => number)).toEqual([1])
  })

  it('tells its agent what to write, from which step on, and never to send the one that is there', () => {
    const asked = restAsked({ id: 12, title: 'Export customers', step: 1, next: 2, left: linesLeft(LINES, LINES) })
    for (const words of ['"Export customers"', '1. Import them from a file.\n2. Send the list by mail.', 'Spec 12 is step 1 just as it stands', 'never send it again', 'from step 2 on', 'plan: a short name for the whole, steps: [{ step: 2, takes: [1], title, … }]', 'each thing in their words']) expect(asked).toContain(words)
    // The plan has its name by then, and some of them their step.
    const goesOn = restAsked({ id: 12, title: 'Export customers', step: 1, next: 4, left: linesLeft(LINES, [LINES[2]!]), plan: 'Customers' })
    expect(goesOn).toContain('{ steps: [{ step: 4, takes: [3], title, … }] }')
    expect(goesOn).not.toContain('a short name')
    expect(goesOn).not.toContain('1. Import')
    // One of the steps that are there may be of that line.
    expect(goesOn).toContain('may be of one of them: send that one with keep: true and takes')
    expect(asked).not.toContain('may be of one of them')
  })

  it('tells it what is left, or that it may be saying the same twice', () => {
    expect(restStillLeft(12, linesLeft(LINES, [LINES[1]!]))).toMatch(/^Of what comes after Spec 12 there is no step yet for:\n2\. Send the list by mail\.\nSend them now/)
    expect(maybeSaidTwice(12, linesLeft(LINES, [LINES[1]!]))).toMatch(/^Spec 12 still says that this comes after it:\n2\. Send the list by mail\.\n.*keep: true and takes/)
  })
})
