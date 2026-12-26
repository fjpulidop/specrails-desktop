/**
 * What the address of a picture says as a path of this computer; null when it is on the internet, or is the picture
 * itself. The server looks for the file by it and each window finds its picture by it (this file is read in both).
 */
export function writtenPath(address: string): string | null {
  const isFile = /^file:/i.test(address)
  if (!isFile && /^(?:[a-z][a-z0-9+.-]+:|\/\/)/i.test(address)) return null
  // `file:///C:/a.png` and `file:///a.png`: the path comes after the name of the computer, which is this one.
  const said = isFile ? address.replace(/^file:(?:\/\/(?:localhost)?(?=\/))?(?:\/(?=[a-z]:))?/i, '') : address
  // A `%` that nothing follows is only that.
  try { return decodeURIComponent(said.replace(/%(?![0-9a-f]{2})/gi, '%25')) } catch { return said }
}
