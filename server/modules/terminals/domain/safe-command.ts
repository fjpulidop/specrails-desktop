/**
 * The commands an in-app agent may run in the project's terminal without asking
 * the person first. Pure.
 *
 * A closed list of whole command lines, not a filter of dangerous ones: whatever
 * is not listed needs the person's yes. An entry belongs here only when it
 * reads (or, like `git fetch`, updates nothing the person works on), runs no code
 * of the project (no scripts, no installs), opens no pager and prints no secret.
 * Every pattern is anchored and none admits a quote, an expansion or a
 * redirection, so there is nothing for the shell to interpret but the `&&` and
 * `;` that join them.
 */
const NAME = '[A-Za-z0-9_][A-Za-z0-9._-]*'

const SAFE_COMMANDS: readonly RegExp[] = [
  /^pwd$/,
  // Names only, and only below the project root: no path outside it, no `..` and no hidden folder by name.
  new RegExp(`^ls( -(l|a|la|al|d|ld))?( (\\./?|(\\./)?${NAME}(/${NAME})*/?))*$`),
  /^uname( -a)?$/,
  /^sw_vers$/,
  /^df -h$/,
  new RegExp(`^which ${NAME}$`),
  new RegExp(`^command -v ${NAME}$`),
  // Not yarn, pnpm, go or cargo: in a repository they may load or download the version it names.
  /^(node|npm|bun|git|gh|python3|docker|claude|codex) --version$/,
  /^git status( (-s|-sb|--short|--branch))?$/,
  /^git branch --show-current$/,
  /^git remote -v$/,
  /^git worktree list$/,
  /^git fetch( origin)?$/,
  /^gh auth status$/,
  /^npm ls --depth=0$/,
  /^npm config get registry$/,
  /^docker (ps( -a)?|info)$/,
  /^brew services list$/,
  /^lsof -i :\d{1,5}$/,
  /^lsof -nP -iTCP:\d{1,5} -sTCP:LISTEN$/,
]

/**
 * An `ls` that names folders of the project by their whole path, with those paths
 * made relative to its root. Only a root written with plain characters: any other
 * would need quotes, which no safe command has.
 */
function relativeToRoot(command: string, root: string): string {
  if (!command.startsWith('ls ') || !/^(\/[A-Za-z0-9._-]+)+$/.test(root)) return command
  return command.split(' ').map((word) => {
    if (word === root || word === `${root}/`) return '.'
    return word.startsWith(`${root}/`) ? `./${word.slice(root.length + 1)}` : word
  }).join(' ')
}

/**
 * One safe command, or several joined by `&&` or `;` when every one of them is.
 * `root` is the project folder the command runs in: `ls` may name it in full.
 */
export function isSafeCommand(command: string, root = ''): boolean {
  // `$` also matches before a final line break: a command with one is never safe.
  if (/[\r\n]/.test(command)) return false
  return command.split(/ && | ?; /).map((part) => relativeToRoot(part, root))
    .every((part) => SAFE_COMMANDS.some((pattern) => pattern.test(part)))
}
