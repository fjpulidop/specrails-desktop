/**
 * The files of the projects, laid out as Desktop keeps them in its own folder, in memory. The server's stores read them
 * through `stand-ins/node-fs.ts`. Nothing is ever written in them: a project is put here whole, from its documents.
 */
interface Home { files: Map<string, { value: unknown; text?: string }>; folders: Map<string, Set<string>> }

export const homeOf = (projectId: string): string => `/cloud/${projectId}`

export function createFiles() {
  const homes = new Map<string, Home>()
  const at = (path: string): Home | undefined => homes.get(path.split('/', 3).join('/'))
  return {
    /** Everything the project has: what it had before is gone. `value`: a text, or what a JSON file says. */
    put(home: string, files: ReadonlyArray<[path: string, value: unknown]>): void {
      const next: Home = { files: new Map(), folders: new Map([[home, new Set<string>()]]) }
      for (const [name, value] of files) {
        next.files.set(`${home}/${name}`, { value })
        const steps = name.split('/')
        for (let depth = 0; depth < steps.length; depth++) {
          const folder = [home, ...steps.slice(0, depth)].join('/'), inside = next.folders.get(folder) ?? new Set<string>()
          next.folders.set(folder, inside.add(steps[depth]!))
        }
      }
      homes.set(home, next)
    },
    drop(home: string): void { homes.delete(home) },
    /** Undefined: there is none. It is written the first time somebody reads it. */
    text(path: string): string | undefined {
      const file = at(path)?.files.get(path)
      return file && (file.text ??= typeof file.value === 'string' ? file.value : JSON.stringify(file.value))
    },
    names(path: string): string[] | undefined { const inside = at(path)?.folders.get(path); return inside && [...inside] },
  }
}
export type Files = ReturnType<typeof createFiles>
