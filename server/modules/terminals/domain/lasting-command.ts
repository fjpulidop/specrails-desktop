/**
 * The commands that an in-app agent asks the person about before it runs them, though they are there and asked for the work: what they do cannot
 * be taken back, is of the whole computer, or leaves it. Any other runs at once. Pure.
 *
 * The whole line is read, whatever the shell: also what is inside quotes, which another shell may be given. A word that only looks like one of
 * these costs a question; nothing here opens what is off limits to agents, which nobody's yes does (`agent-policy`).
 */
/** Where a command may begin: also after the quote of `bash -c "…"`, and with its folder before it. */
const AT = '(?:^|[\\s;&|({`"\'=/\\\\])', END = '(?=$|[\\s;&|)}`"\'])'
const words = (...all: string[]): RegExp => new RegExp(`${AT}(?:${all.join('|')})(?:\\.exe)?${END}`, 'i')

const LASTING: readonly RegExp[] = [
  // What is deleted, or written over.
  words('rm', 'rmdir', 'rd', 'del', 'erase', 'unlink', 'shred', 'srm', 'truncate', 'dd', 'mkfs[.\\w]*', 'diskutil', 'diskpart', 'format-volume', 'remove-\\w+', 'clear-\\w+', 'mv', 'move', 'move-item', 'robocopy', 'rsync', 'tee', 'tee-object', 'patch', 'set-content', 'add-content', 'out-file'),
  /\b(?:sed|perl|ruby)\b[^;&|]*\s(?:-[a-z]*i|--in-place)/i, /\b(?:write|append)(?:file|all)\w*\s*\(/i,
  /(?:^|[;&|({]\s*)ri\s/i, /\bformat\s+[a-z]:/i,
  /\b(?:delete|unlink|rmtree|rimraf|rmdir|rm)(?:sync|file|directory|tree)?\b\s*\(/i, /(?:^|\s)-delete\b/i, /\bos\.(?:remove|unlink|rename)\b/i, /\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b/i,
  // A file written from what a command says. Not one of the temporary folder, nor what is thrown away.
  /(?<![-=\d&>])(?:[12*]|&)?>(?![>&=])\s*(?!["']?(?:\/dev\/null|nul\b|\$null|\/tmp\/|\/private\/tmp\/|\$TMPDIR|\$env:TEMP|\$env:TMP\b|%TEMP%|%TMP%))["']?[\w./\\~$%{:-]/i,
  // With the permissions of an administrator, or what other programs are doing.
  words('sudo', 'doas', 'su', 'runas', 'gsudo', 'pkexec', 'kill', 'pkill', 'killall', 'taskkill', 'stop-process', 'stop-service', 'shutdown', 'reboot', 'halt', 'poweroff', 'restart-\\w+', 'stop-computer', 'launchctl', 'systemctl', 'schtasks', 'crontab', 'reg', 'regedit', 'sc', 'netsh', 'setx', 'chmod', 'chown', 'chgrp', 'icacls', 'takeown', 'set-executionpolicy', 'set-acl', 'set-itemproperty', 'new-itemproperty', 'new-service', 'register-scheduledtask', 'bcdedit', 'dism', 'csrutil', 'spctl', 'security', 'cmdkey'),
  /-verb\s+["']?runas/i, /\bdefaults\s+(?:write|delete)\b/i, /\bdo\s+shell\s+script\b/i, /\b(?:runtime|filesystem)?\.?kill\s*\(/i,
  // Tools of the whole computer.
  /\b(?:brew|apt|apt-get|port|dnf|yum|zypper|pacman|apk|snap|flatpak|choco|scoop|winget|msiexec|pipx|gem|cargo|go|pip3?|uv\s+tool)\s+(?:-\S+\s+)*(?:install|uninstall|upgrade|update|remove|autoremove|purge|reinstall|add|del|-S\w*|-R\w*)\b/i, /\bmsiexec\b/i, /\binstall-(?:module|package|script|windowsfeature)\b/i,
  /\b(?:npm|pnpm|bun|yarn)\b[^;&|]*\s(?:-g|--global|global)\b/i, /\bcorepack\s+(?:enable|disable)\b/i,
  // What leaves this computer, and what is published.
  words('ssh', 'scp', 'sftp', 'ftp', 'nc', 'ncat', 'netcat', 'telnet', 'mail', 'sendmail', 'send-mailmessage'),
  /\b(?:publish|unpublish|deploy|release)\b/i, /\b(?:docker|podman)\b[^;&|]*\s(?:push|login|rmi?|prune|kill|stop|down)\b/i, /\b(?:kubectl|helm|terraform|tofu|pulumi|ansible\S*|aws|gcloud|az|flyctl|fly|vercel|netlify|wrangler|heroku|railway|supabase|firebase)\s/i,
  /\bcurl\b(?=.*\s(?:-d|-F|-T|-X|--data\S*|--form\S*|--upload-file|--request|--json)(?:\b|[\s=]))/i, /\bcurl\b.*\s-(?:[dFTX]\S|[a-z]*[dFTX]\s)/, /\bwget\b(?=.*\s--(?:post|method|body))/i, /\s-method\s+["']?(?!get\b)\w/i, /\.(?:upload|post)\w*\s*\(/i,
  // Seen by the other devices of the network.
  /\b0\.0\.0\.0\b|(?:^|\s)--host(?:$|[\s=](?!\s*(?:localhost|127\.|\[?::1)))/i,
  // What makes another thing of the words that come after.
  words('alias', 'doskey', 'set-alias', 'new-alias'),
  // Another program that is brought, or hidden, and run at once.
  /\|\s*(?:\S*[/\\])?(?:ba|z|da|k|fi)?sh\b/i, /\|\s*(?:pwsh|powershell|cmd|python\d?|node|ruby|perl|iex|invoke-expression)\b/i, words('eval', 'iex', 'invoke-expression'), /<\(|\s-e(?:nc|ncodedcommand|c)?\s+[A-Za-z0-9+/=]{24,}/i, /\bbase64\b/i,
  // Work of the person in a repository.
  /\bgit\b[^;&|]*?\s(?:push|reset|clean|restore|checkout|switch|rebase|merge|pull|stash|commit|revert|cherry-pick|am|apply|filter-\w+|update-ref|gc|prune|rm|mv|config(?!\s+(?:--(?:get|list)|-l\b)))(?=$|[\s;&|)"'])/i,
  /\bgit\b[^;&|]*?\s(?:branch|tag|remote|worktree|submodule|reflog)\s+(?:-[dDmMfc]|--delete|--force|add|remove|rename|set-url|prune|expire|delete|deinit|update)/i,
  /\bgh\b[^;&|]*?\s(?:create|merge|close|delete|edit|comment|review|reopen|ready|sync|fork|rename|archive|set|workflow\s+run|cancel|rerun|enable|disable|login|logout|refresh|transfer|lock|upload)\b/i, /\bgh\s+api\b(?=.*\s(?:-X|--method|-f|-F|--field|--raw-field|--input))/i,
]

/** It cannot be taken back, or it goes beyond the project: the person says yes to it first. */
export function isLastingCommand(command: string): boolean {
  // Several lines may be told apart in ways that this does not see.
  return /[\r\n\0]/.test(command) || LASTING.some(pattern => pattern.test(command))
}
