// Public API of the Tapflow plugin (iOS Simulator / Android emulator streaming): rules, use cases, routes and wiring.
export { TAPFLOW_VERSION, type TapflowPhase, type TapflowStatus, type TapflowIssue } from './domain'
export { createTapflowPlugin, type TapflowPlugin } from './application'
export { registerTapflowRoutes } from './adapters/http'
export { mobileTests, createTapflowRuntime, shutdownTapflowDevice, tapflowDeviceWindows, tapflowRoots, withDeviceFootprints } from './runtime'
