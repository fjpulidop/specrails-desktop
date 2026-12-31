# Specrails — bash shell-integration shim
# Loaded via --rcfile when the user spawns a terminal in the app.
# Sources the user's real login files, then layers OSC 133 / OSC 1337 hooks on top.

export SPECRAILS_SHELL_INTEGRATION_LOADED=1

# The name this very shell signs its marks with and, in the terminal a mission's commands share, the folder
# where the app leaves them. Out of the environment at once: nothing started from here can pass for this shell.
__sr_mark="$SPECRAILS_SHELL_MARK" __sr_dir="$SPECRAILS_SHELL_DIR"
unset SPECRAILS_SHELL_MARK SPECRAILS_SHELL_DIR

# A login bash reads no --rcfile, so it is not started as one: its files are read here, in its own order.
# shellcheck disable=SC1090,SC1091
{
  [[ -r /etc/profile ]] && source /etc/profile
  if [[ -r "$HOME/.bash_profile" ]]; then source "$HOME/.bash_profile"
  elif [[ -r "$HOME/.bash_login" ]]; then source "$HOME/.bash_login"
  elif [[ -r "$HOME/.profile" ]]; then source "$HOME/.profile"
  fi
}

# Before each prompt: how the last command ended, the person's own prompt commands and, last, the prompt.
__sr_state=drawing __sr_bang=''
__sr_before() {
  local code=$?
  __sr_state=drawing
  # The variables, for a second terminal opened while this one is busy.
  [[ -n "$__sr_dir" ]] && { "$__sr_env" -0 >| "$__sr_dir/env"; } 2>/dev/null
  printf '\e]133;D;%d;sr=%s\a' "$code" "$__sr_mark"
  [[ -n "$__sr_bang" ]] && { set -H; __sr_bang=''; }
  return "$code"
}
__sr_after() {
  # A line it wants more of cannot take a command: the app leaves that line first.
  [[ -z "$__sr_dir" || "$PS2" == *"133;P;k=s;sr=$__sr_mark"* ]] || PS2='\[\e]133;P;k=s;sr='"$__sr_mark"'\a\]'"$PS2"
  printf '\e]1337;CurrentDir=%s\a\e]133;A;sr=%s;take=%s\a' "$PWD" "$__sr_mark" "$__sr_how"
  __sr_state=prompt
}
__sr_each="$(printf '%s\n' "${PROMPT_COMMAND[@]}")"
unset PROMPT_COMMAND
PROMPT_COMMAND=$'__sr_before\n'"$__sr_each"$'\n__sr_after'

# Just before a command runs. Bash 4.4 has a text for that; an older one, a trap on its first simple command.
if ((BASH_VERSINFO[0] * 100 + BASH_VERSINFO[1] >= 404)); then
  PS0='\e]133;B\a\e]133;C;sr='"$__sr_mark"'\a'"${PS0-}"
else
  __sr_debug() {
    [[ "$__sr_state" == prompt && -z "${COMP_LINE-}" && "$BASH_COMMAND" != __sr_* ]] || return 0
    __sr_state=running
    printf '\e]133;B\a\e]133;C;sr=%s\a' "$__sr_mark"
  }
  # The person's own trap goes on after ours.
  __sr_each="$(trap -p DEBUG)"
  __sr_each="${__sr_each#trap -- }"
  eval "__sr_each=${__sr_each% DEBUG}"
  trap -- '__sr_debug "$_"'"${__sr_each:+; $__sr_each}" DEBUG
fi

# The app leaves a command in "next" and presses the key: the line is filled with it (the app sends Enter), and
# "!" is only "!" until the next prompt. Bash 3.2 cannot fill its line: there the app types the command.
__sr_how=type
((BASH_VERSINFO[0] >= 4)) && __sr_how=fill
if [[ -n "$__sr_dir" ]]; then
  # Found once: a command may leave a PATH without them.
  __sr_env="$(type -P env)" __sr_mv="$(type -P mv)"
  __sr_take() {
    # It belongs to whoever moves it: the app may have taken it back.
    "$__sr_mv" -f "$__sr_dir/next" "$__sr_dir/taken" 2>/dev/null || return 0
    printf '\e]133;T;sr=%s\a' "$__sr_mark"
    [[ $- == *H* ]] && { set +H; __sr_bang=1; }
    # Read, not $(<...): after a substitution in a key, bash 5.2 runs only the first word of the line.
    [[ "$__sr_how" == fill ]] && { IFS= read -r READLINE_LINE <"$__sr_dir/taken"; READLINE_POINT=${#READLINE_LINE}; }
    : >| "$__sr_dir/taken"
  }
  for __sr_each in emacs vi-insert vi-command; do bind -m "$__sr_each" -x '"\C-x\C-]": __sr_take' 2>/dev/null; done
  unset __sr_each
fi
