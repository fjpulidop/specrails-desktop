
const TONES = [
  'accent-primary',
  'accent-info',
  'accent-success',
  'accent-secondary',
  'accent-warning',
  'accent-highlight',
] as const

type Tone = (typeof TONES)[number]

export function hashLabelToTone(label: string): Tone {
  let hash = 0x811c9dc5
  const lower = label.toLowerCase()
  for (let i = 0; i < lower.length; i += 1) {
    hash ^= lower.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return TONES[hash % TONES.length]
}

