import { cloudWorld } from '../../world/cloud-world'

/** The demo's Desktop offers a phone the few files its projects have. */
export const isCodeExplorerEnabled = (): boolean => true
/** Only the scene with more than one computer has them: in the others everything is on this one. */
export const isCloudProfilesEnabled = (): boolean => cloudWorld.isOn()
/** No agent runs here. */
export const isAgentPolicyHookEnabled = (): boolean => false
