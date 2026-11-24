# shellcheck shell=bash
# Print the first instruction to skip the workflows in a message, or nothing: a
# failure is an error, not the lack of one. The instructions are those of
# https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs
# The page says nothing on the case, and wants the trailer at the end. Refusing
# every case, and the trailer on any line, is stricter. It is project policy: a
# squash puts the messages of the commits one after the other.
#
# The body is a subshell: nocasematch must not reach the other checks.
skip_instruction() (
  LC_ALL=C
  shopt -s nocasematch
  # ^ and $ are the ends of the message, not of a line.
  pattern='(\[(skip ci|ci skip|no ci|skip actions|actions skip)\])'
  pattern+=$'|(^|\n)[[:blank:]]*(skip-checks:[[:blank:]]*true)[[:space:]]*($|\n)'
  # A pattern that bash cannot use matches nothing either.
  [[ '[skip ci]' =~ $pattern ]] || exit 2
  if [[ $1 =~ $pattern ]]; then
    printf '%s\n' "${BASH_REMATCH[1]}${BASH_REMATCH[4]}"
  fi
)
