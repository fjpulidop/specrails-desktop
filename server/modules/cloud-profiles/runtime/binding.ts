/**
 * The one cloud-profiles service of this server, bound at startup (like the execution slots).
 * Whoever builds a Spec's environment asks here who may work on it; without a bound service
 * (tests, the feature switched off) every project is only on this computer.
 */
import { LOCAL_OWNERSHIP, type SpecOwnership } from '../../specs/domain/spec-ownership'

let bound: ((projectId: string) => SpecOwnership) | null = null
export function bindProjectOwnership(of: ((projectId: string) => SpecOwnership) | null): void { bound = of }
export const ownershipOf = (projectId: string): SpecOwnership => bound?.(projectId) ?? LOCAL_OWNERSHIP
