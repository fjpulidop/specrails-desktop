# Specrails — zsh shell-integration shim
# Loaded via ZDOTDIR override when the user spawns a terminal in the app.
# Sources the user's real login files, then layers OSC 133 / OSC 1337 hooks on top.

# Sentinel so the server can detect bootstrap success.
export SPECRAILS_SHELL_INTEGRATION_LOADED=1

# The name this very shell signs its marks with and, in the terminal a mission's commands share, the folder
# where the app leaves them. Out of the environment at once: nothing started from here can pass for this shell.
__sr_mark="$SPECRAILS_SHELL_MARK" __sr_dir="$SPECRAILS_SHELL_DIR"
unset SPECRAILS_SHELL_MARK SPECRAILS_SHELL_DIR

# The ZDOTDIR override makes zsh read its startup files from the shim dir, so the
# user's own ~/.zshenv/.zprofile/.zshrc/.zlogin are skipped — losing PATH,
# Homebrew, nvm/fnm/asdf, etc. Source them ourselves from the user's real ZDOTDIR
# (default $HOME), in zsh's normal login order, before installing our hooks so we
# don't stomp on the user's precmd/preexec arrays.
__sr_uz="${SPECRAILS_REAL_ZDOTDIR:-$HOME}"
# macOS keeps the history beside the start-up files: beside the shim it would be lost with the terminal.
[[ "$HISTFILE" == "$ZDOTDIR/.zsh_history" ]] && HISTFILE="$__sr_uz/.zsh_history"
[[ -r "$__sr_uz/.zshenv" ]]  && source "$__sr_uz/.zshenv"
[[ -r "$__sr_uz/.zprofile" ]] && source "$__sr_uz/.zprofile"
[[ -r "$__sr_uz/.zshrc" ]]    && source "$__sr_uz/.zshrc"
[[ -r "$__sr_uz/.zlogin" ]]   && source "$__sr_uz/.zlogin"
unset __sr_uz

# Helper: print OSC 133 sequences. \a is the BEL (ST) terminator.
__sr_osc_prompt_start() { print -n -- $'\e]133;A;sr='"$__sr_mark"$';take=run\a' }
__sr_osc_prompt_end()   { print -n -- $'\e]133;B\a' }
__sr_osc_pre_exec()     { print -n -- $'\e]133;C;sr='"$__sr_mark"$'\a' }
__sr_osc_post_exec()    { print -n -- $'\e]133;D;'"${1:-0};sr=$__sr_mark"$'\a' }
__sr_osc_cwd()          { print -n -- $'\e]1337;CurrentDir='"$PWD"$'\a' }

# Track exit code of the last command for OSC 133;D.
__sr_last_exit=0

# precmd: runs before every prompt. Emits prompt-start and CWD.
__sr_precmd() {
  __sr_last_exit=$?
  [[ -n "$__sr_dir" ]] && __sr_after_command
  __sr_osc_post_exec "$__sr_last_exit"
  __sr_osc_cwd
  __sr_osc_prompt_start
}

# preexec: runs just before a command executes. Emits pre-exec and prompt-end.
__sr_preexec() {
  __sr_osc_prompt_end
  __sr_osc_pre_exec
}

# Append (do not overwrite) so user-defined hooks are preserved.
typeset -ga precmd_functions preexec_functions
precmd_functions+=("__sr_precmd")
preexec_functions+=("__sr_preexec")

# The app leaves a command in "next" and presses the key: it runs here as it is written, as a script would
# ("!" is only "!", what follows "#" is a comment, nothing is corrected). The person's own way of typing
# comes back with the next prompt, and so does what they had half written.
if [[ -n "$__sr_dir" ]]; then
  typeset -gA __sr_kept
  # Found once: a command may leave a PATH without them.
  __sr_env="$(whence -p env)" __sr_mv="$(whence -p mv)"
  __sr_take() {
    # It belongs to whoever moves it: the app may have taken it back.
    [[ $CONTEXT == start ]] && "$__sr_mv" -f "$__sr_dir/next" "$__sr_dir/taken" 2>/dev/null || return 0
    [[ -n "$BUFFER" ]] && zle .push-line
    print -n -- $'\e]133;T;sr='"$__sr_mark"$'\a'
    local option
    for option in interactivecomments correct correctall; do __sr_kept[$option]=$options[$option]; done
    __sr_histchars=$histchars __sr_eol=${PROMPT_EOL_MARK+=}${PROMPT_EOL_MARK-unset}
    setopt interactive_comments no_correct no_correct_all
    histchars=$'\x01\x01#' PROMPT_EOL_MARK=''
    BUFFER="$(<"$__sr_dir/taken")" CURSOR=$#BUFFER
    : >| "$__sr_dir/taken"
    zle .accept-line
  }
  # Also leaves the variables, for a second terminal opened while this one is busy.
  __sr_after_command() {
    if (( $#__sr_kept )); then
      local option
      for option in ${(k)__sr_kept}; do options[$option]=$__sr_kept[$option]; done
      __sr_kept=() histchars=$__sr_histchars
      if [[ $__sr_eol == unset ]]; then unset PROMPT_EOL_MARK; else PROMPT_EOL_MARK=${__sr_eol#=}; fi
    fi
    { "$__sr_env" -0 >| "$__sr_dir/env" } 2>/dev/null
    # At every prompt: something of the person's may have set their keys, or their prompts, anew.
    local keymap
    for keymap in emacs viins vicmd; do bindkey -M $keymap '^X^]' __sr_take; done
    # A line it wants more of cannot take a command: the app leaves that line first.
    [[ "$PS2" == *"133;P;k=s;sr=$__sr_mark"* ]] || PS2=$'%{\e]133;P;k=s;sr='"$__sr_mark"$'\a%}'"$PS2"
  }
  zle -N __sr_take
fi
