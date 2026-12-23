/** `os` for the server's code in this page: there is no home folder to tell apart in what is shown. */
export const homedir = (): string => ''
export const tmpdir = (): string => '/tmp'
export const platform = (): string => 'browser'
export const hostname = (): string => ''
export default { homedir, tmpdir, platform, hostname }
