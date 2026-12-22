import { describe, expect, it } from 'vitest'
import {
  isMessageCommand,
  matchSlashCommands,
  parseSlashCommand,
  resolveEffortArg,
  resolveModelArg,
  slashArgumentContext,
  slashInsertText,
  SLASH_COMMANDS,
} from '../slash-commands'
import { isFocusComposerChord, isSendChord, keepsOwnCommandK } from '../composer-keys'

describe('slash command parsing', () => {
  it('recognises the known commands at the start of the draft', () => {
    expect(parseSlashCommand('/model opus')).toMatchObject({ name: 'model', args: 'opus', command: { id: 'model' } })
    expect(parseSlashCommand('  /Compact ')).toMatchObject({ name: 'compact', args: '', command: { id: 'compact' } })
    expect(parseSlashCommand('/fresh')?.command.id).toBe('compact')
    expect(parseSlashCommand('/steer use the other API\nplease')).toMatchObject({ command: { id: 'steer' }, args: 'use the other API\nplease' })
    expect(parseSlashCommand('/help')?.command.id).toBe('help')
  })

  it('sends anything else unchanged (provider commands, paths, a slash later, missing arguments)', () => {
    for (const text of ['/review', '/create spec', '/usr/bin/env', 'please /compact', '/steer', '/queue   ', '/plan now', '/cost me', 'model']) {
      expect(parseSlashCommand(text), text).toBeNull()
    }
  })

  it('tells message commands apart', () => {
    expect(isMessageCommand(parseSlashCommand('/interrupt stop that')!)).toBe(true)
    expect(isMessageCommand(parseSlashCommand('/interrupt')!)).toBe(false)
    expect(isMessageCommand(parseSlashCommand('/queue later')!)).toBe(true)
  })
})

describe('slash command autocomplete', () => {
  it('lists name prefixes first, then names containing the query', () => {
    expect(matchSlashCommands('').map((command) => command.id)).toEqual(SLASH_COMMANDS.map((command) => command.id))
    expect(matchSlashCommands('co').map((command) => command.id)).toEqual(['compact', 'cost'])
    expect(matchSlashCommands('fr').map((command) => command.id)).toEqual(['compact'])
    expect(matchSlashCommands('ue').map((command) => command.id)).toEqual(['queue'])
    expect(matchSlashCommands('zz')).toEqual([])
  })

  it('offers argument choices only while the caret is in a /model or /effort argument', () => {
    expect(slashArgumentContext('/model op')).toMatchObject({ command: { id: 'model' }, query: 'op', start: 7, end: 9 })
    expect(slashArgumentContext('/effort ')).toMatchObject({ command: { id: 'effort' }, query: '', start: 8 })
    expect(slashArgumentContext('/model')).toBeNull()
    expect(slashArgumentContext('/steer x')).toBeNull()
    expect(slashArgumentContext('/model op more')).toBeNull()
    expect(slashArgumentContext('/model op', 3)).toBeNull()
    expect(slashInsertText(SLASH_COMMANDS.find((command) => command.id === 'model')!)).toBe('/model ')
    expect(slashInsertText(SLASH_COMMANDS.find((command) => command.id === 'plan')!)).toBe('/plan')
  })

  it('resolves model and effort arguments by value, label or a unique prefix', () => {
    const models = [{ value: 'opus', label: 'Opus 5.6' }, { value: 'sonnet', label: 'Sonnet 5' }, { value: 'sonnet-1m', label: 'Sonnet 5 (1M)' }]
    expect(resolveModelArg('OPUS', models)?.value).toBe('opus')
    expect(resolveModelArg('opus 5.6', models)?.value).toBe('opus')
    const versions = [{ value: 'opus', label: 'Claude Opus 5.6' }, { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', archived: true }]
    expect(resolveModelArg('claude opus', versions)?.value).toBe('opus')
    expect(resolveModelArg('claude opus 5.5', versions)?.value).toBe('claude-opus-5-5')
    expect(resolveModelArg('op', models)?.value).toBe('opus')
    expect(resolveModelArg('son', models)).toBeNull()
    expect(resolveModelArg('', models)).toBeNull()
    expect(resolveEffortArg('hi', ['low', 'medium', 'high'])).toBe('high')
    expect(resolveEffortArg('x', ['low'])).toBeNull()
  })
})

describe('composer chords', () => {
  const key = (init: Partial<KeyboardEvent>) => ({ key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent
  it('sends with ⌘↵ on macOS and Ctrl+Enter elsewhere', () => {
    expect(isSendChord(key({ metaKey: true }), true)).toBe(true)
    expect(isSendChord(key({ ctrlKey: true }), true)).toBe(false)
    expect(isSendChord(key({ ctrlKey: true }), false)).toBe(true)
    expect(isSendChord(key({ metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(isSendChord(key({}), true)).toBe(false)
  })
  it('focuses with ⌘K / Ctrl+K and leaves dialogs, terminals and editors alone', () => {
    expect(isFocusComposerChord(key({ key: 'k', metaKey: true }), true)).toBe(true)
    expect(isFocusComposerChord(key({ key: 'K', ctrlKey: true }), false)).toBe(true)
    expect(isFocusComposerChord(key({ key: 'k', ctrlKey: true }), true)).toBe(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const inner = document.createElement('input')
    dialog.appendChild(inner)
    expect(keepsOwnCommandK(inner)).toBe(true)
    expect(keepsOwnCommandK(document.body)).toBe(false)
  })
})
