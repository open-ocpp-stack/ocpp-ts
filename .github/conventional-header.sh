# shellcheck shell=bash
# The header of a Conventional Commit, shared by the check of the commits and
# the check of the pull request title.
is_conventional_header() {
  local pattern='^[[:alpha:]][[:alnum:]-]*(\([^()[:cntrl:]]+\))?!?: [^[:space:]].*$'
  [[ $1 =~ $pattern ]]
}
