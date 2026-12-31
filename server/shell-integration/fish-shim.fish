# Specrails — fish shell-integration shim
# Sourced via `fish -C "source <this-file>"`, which runs after the user's
# config.fish / conf.d, so the user's real fish config is preserved.

set -gx SPECRAILS_SHELL_INTEGRATION_LOADED 1

# The name this very shell signs its marks with and, in the terminal a mission's commands share, the folder
# where the app leaves them. Out of the environment at once: nothing started from here can pass for this shell.
set -g __sr_mark "$SPECRAILS_SHELL_MARK"
set -g __sr_dir "$SPECRAILS_SHELL_DIR"
set -e SPECRAILS_SHELL_MARK
set -e SPECRAILS_SHELL_DIR

function __sr_osc_prompt_start
    printf '\e]133;A;sr=%s;take=run\a' $__sr_mark
end

function __sr_osc_prompt_end
    printf '\e]133;B\a'
end

function __sr_osc_pre_exec
    printf '\e]133;C;sr=%s\a' $__sr_mark
end

function __sr_osc_post_exec
    printf '\e]133;D;%d;sr=%s\a' $argv[1] $__sr_mark
end

function __sr_osc_cwd
    printf '\e]1337;CurrentDir=%s\a' (pwd)
end

function __sr_preexec --on-event fish_preexec
    __sr_osc_prompt_end
    __sr_osc_pre_exec
end

# The variables, for a second terminal opened while this one is busy. Its programs are found once: a command
# may leave a PATH without them.
set -g __sr_env (command -s env)
set -g __sr_mv (command -s mv)
function __sr_leave
    test -n "$__sr_dir"; and $__sr_env -0 >"$__sr_dir/env" 2>/dev/null
end

function __sr_postexec --on-event fish_postexec
    set -l code $status
    __sr_leave
    __sr_osc_post_exec $code
end

# A line that fish does not understand, or that is cancelled, never runs, and no new prompt is told: it ends here.
function __sr_posterror --on-event fish_posterror
    __sr_osc_post_exec 127
    __sr_osc_prompt_start
end
function __sr_cancel --on-event fish_cancel
    __sr_osc_post_exec 130
    __sr_osc_prompt_start
end

# Every prompt, the first one included.
function __sr_prompt --on-event fish_prompt
    if not set -q __sr_drawn
        set -g __sr_drawn 1
        __sr_leave
    end
    __sr_osc_cwd
    __sr_osc_prompt_start
end

# The app leaves a command in "next" and presses the key: it runs here as it is written, outside the function so
# that what fish says of a wrong line does not name this file.
if test -n "$__sr_dir"
    function __sr_take
        # It belongs to whoever moves it: the app may have taken it back.
        $__sr_mv -f "$__sr_dir/next" "$__sr_dir/taken" 2>/dev/null; or return
        printf '\e]133;T;sr=%s\a' $__sr_mark
        commandline -r -- (string collect <"$__sr_dir/taken")
        echo -n >"$__sr_dir/taken"
    end
    bind \e\[24~s '__sr_take; and commandline -f execute'
    bind -M insert \e\[24~s '__sr_take; and commandline -f execute' 2>/dev/null
end
