import { attachedId, writtenPath } from '../../../../../server/modules/missions/runtime/written-path'

interface HastNode { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] }

/** The name of the file that a path says, of this computer or of any other. */
export const fileNameOf = (path: string): string => attachedId(path) ? '' : path.split(/[\\/]/).filter(Boolean).pop() ?? ''

/** What names an address: the file that it ends in, or whose it is. */
function nameOnTheInternet(address: string): string {
  const [, host = '', path = ''] = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)([^?#]*)/i.exec(address) ?? []
  try { return fileNameOf(decodeURIComponent(path)) || host } catch { return host }
}

/**
 * The pictures of a text that an agent writes. One of a file says its path (`data-path`), by which it is found among the
 * files of its message (`AgentAttachment.writtenAs`): the page never asks for it by itself. One of the internet is a link
 * with its words: nothing is asked of any other place because of what a text says. A link to an attached file is only its
 * words: the file is under the message.
 */
export function rehypePictures() {
  const look = (node: HastNode, isInLink: boolean): void => {
    node.children = node.children?.map((child) => {
      if (child.tagName === 'a' && attachedId(String(child.properties?.href ?? ''))) {
        look(child, false)
        // What draws it reads the properties of every element, also of one that has none.
        return { type: 'element', tagName: 'span', properties: {}, children: child.children }
      }
      if (child.tagName !== 'img') {
        look(child, isInLink || child.tagName === 'a')
        return child
      }
      const { src, ...said } = child.properties ?? {}
      const address = String(src ?? ''), path = writtenPath(address)
      if (path !== null) return { ...child, properties: { ...said, dataPath: path, dataInLink: isInLink || undefined } }
      const words = { type: 'text', value: String(said.alt || nameOnTheInternet(address)) }
      return isInLink ? words : { type: 'element', tagName: 'a', properties: { href: address, target: '_blank', rel: 'noreferrer' }, children: [words] }
    })
  }
  return (tree: HastNode): void => look(tree, false)
}
