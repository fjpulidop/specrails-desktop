/** What the sample's Specs say in each language, by the key of the Spec. */
import type { SampleLocale, SampleSpecTexts } from '../domain'
import { de } from './de'
import { en } from './en'
import { es } from './es'
import { fr } from './fr'
import { it } from './it'
import { ja } from './ja'
import { pt } from './pt'
import { zh } from './zh'

export const SAMPLE_SPEC_TEXTS: Record<SampleLocale, SampleSpecTexts> = { en, es, fr, de, pt, it, zh, ja }
