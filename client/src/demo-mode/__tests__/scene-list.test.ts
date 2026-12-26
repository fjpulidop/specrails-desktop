import { describe, expect, it } from 'vitest'
import { sceneList } from '../../../vite.scene-list'
import { sceneFor, sceneIds } from '../world/scenes'

describe('the list of scenes that the demo is published with', () => {
  it('names the scenes that the app opens, and each name opens its own', () => {
    const files = new Map<string, string>()
    const { generateBundle } = sceneList() as unknown as { generateBundle(this: { emitFile(file: { fileName: string; source: string }): void }): void }
    generateBundle.call({ emitFile: ({ fileName, source }) => { files.set(fileName, source) } })

    expect([...files.keys()]).toEqual(['scenes.json'])
    const names = JSON.parse(files.get('scenes.json')!) as string[]
    expect(names).toEqual(sceneIds())
    expect(names.map(name => sceneFor(name, 'en').id)).toEqual(names)
  })
})
