// Which repositories Specrails clones by itself. It depends on nothing: the web demo runs it in the page.

/** The address a repository is cloned from, or why it is not. Only GitHub repository identities, never arbitrary Git transports or credentials. */
export function readGithubUrl(value: unknown): { url: string } | { refused: string } {
  if (typeof value !== 'string') return { refused: 'Enter a GitHub repository URL' }
  const match = /^(?:(https:\/\/github\.com\/)|(git@github\.com:)|(ssh:\/\/git@github\.com\/))?([\w-]+)\/([\w.-]+?)\/?$/.exec(value.trim())
  if (!match) return { refused: 'Use https://github.com/owner/repo or git@github.com:owner/repo' }
  const repo = match[5].replace(/\.git$/, '')
  if (!repo || repo === '.' || repo === '..') return { refused: 'Invalid GitHub repository name' }
  return { url: match[2] || match[3] ? `git@github.com:${match[4]}/${repo}.git` : `https://github.com/${match[4]}/${repo}.git` }
}

/** Whether it is one of those. `remote`: `host/path`. */
export const canClone = (remote: string): boolean => 'url' in readGithubUrl(`https://${remote}`)
