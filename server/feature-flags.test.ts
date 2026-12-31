import { describe, it, expect, afterEach, vi } from 'vitest'
import { isCodeExplorerEnabled, isBrowserCaptureEnabled, isCloudProfilesEnabled, cloudProfilesServer } from './feature-flags'

describe('feature-flags', () => {
  const savedCode = process.env.SPECRAILS_CODE_EXPLORER
  const savedBrowser = process.env.SPECRAILS_BROWSER_CAPTURE

  afterEach(() => {
    if (savedCode === undefined) delete process.env.SPECRAILS_CODE_EXPLORER
    else process.env.SPECRAILS_CODE_EXPLORER = savedCode
    if (savedBrowser === undefined) delete process.env.SPECRAILS_BROWSER_CAPTURE
    else process.env.SPECRAILS_BROWSER_CAPTURE = savedBrowser
  })

  it('isCodeExplorerEnabled defaults ON and opts out on "false"', () => {
    delete process.env.SPECRAILS_CODE_EXPLORER
    expect(isCodeExplorerEnabled()).toBe(true)
    process.env.SPECRAILS_CODE_EXPLORER = 'false'
    expect(isCodeExplorerEnabled()).toBe(false)
    process.env.SPECRAILS_CODE_EXPLORER = 'true'
    expect(isCodeExplorerEnabled()).toBe(true)
  })

  it('isBrowserCaptureEnabled defaults ON and opts out on "false"', () => {
    delete process.env.SPECRAILS_BROWSER_CAPTURE
    expect(isBrowserCaptureEnabled()).toBe(true)
    process.env.SPECRAILS_BROWSER_CAPTURE = 'false'
    expect(isBrowserCaptureEnabled()).toBe(false)
    process.env.SPECRAILS_BROWSER_CAPTURE = '1'
    expect(isBrowserCaptureEnabled()).toBe(true)
  })
})

describe('cloud profiles', () => {
  afterEach(() => { vi.unstubAllEnvs() })
  it('are on until somebody turns them off, whatever server they use', () => {
    const read = (on: string, url: string): [boolean, string] => { vi.stubEnv('SPECRAILS_CLOUD_PROFILES', on); vi.stubEnv('SPECRAILS_CLOUD_URL', url); return [isCloudProfilesEnabled(), cloudProfilesServer()] }
    expect(read('', '')).toEqual([true, 'https://cloud.specrails.dev'])
    expect(read('true', '')).toEqual([true, 'https://cloud.specrails.dev'])
    expect(read('', 'http://127.0.0.1:4400/')).toEqual([true, 'http://127.0.0.1:4400'])
    expect(read('false', '')[0]).toBe(false)
    expect(read('false', 'http://127.0.0.1:4400')[0]).toBe(false)
  })
})
