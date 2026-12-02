# bash completion for agentferry and agentferry-handoff
_agentferry_names() { agentferry ps --format '{{.Name}}' 2>/dev/null; }

_agentferry() {
  local cur=${COMP_WORDS[COMP_CWORD]} prev=${COMP_WORDS[COMP_CWORD-1]}
  local cmds="ps new run groups ls logs inspect attach stop phone desk cloud events help --version"
  if (( COMP_CWORD == 1 )); then
    mapfile -t COMPREPLY < <(compgen -W "$cmds" -- "$cur"); return
  fi
  case ${COMP_WORDS[1]} in
    ps) [[ $prev == --format ]] && { mapfile -t COMPREPLY < <(compgen -W "json '{{.Name}}' '{{.Name}}\t{{.Link}}'" -- "$cur"); return; }
        [[ $prev == --filter ]] && { mapfile -t COMPREPLY < <(compgen -W "name= where=phone where=desk where=terminal status=idle status=busy group= project=" -- "$cur"); compopt -o nospace 2>/dev/null; return; }
        mapfile -t COMPREPLY < <(compgen -W "--filter --format" -- "$cur") ;;
    new) local pdir=${AGENTFERRY_PROJECTS_DIR:-${CCR_PROJECTS_DIR:-$HOME/Projects}}
         case $prev in -p|--prompt) mapfile -t COMPREPLY < <(compgen -f -- "$cur"); return ;; esac
         if (( COMP_CWORD == 2 )); then
           mapfile -t COMPREPLY < <(compgen -W "$(find "$pdir" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%f\n' 2>/dev/null)" -- "$cur")
         elif (( COMP_CWORD == 3 )); then
           local dir; dir=$(realpath "$pdir/${COMP_WORDS[2]}" 2>/dev/null)
           mapfile -t COMPREPLY < <(compgen -W "none $(agentferry groups 2>/dev/null | awk -v d="${dir/#$HOME/\~}" '/^[^ ]/{cur=$1} /^    /&&cur==d{print $1}')" -- "$cur")
         else
           mapfile -t COMPREPLY < <(compgen -W "-p --dry-run" -- "$cur")
         fi ;;
    run) case $prev in
           -p|--prompt) mapfile -t COMPREPLY < <(compgen -f -- "$cur") ;;
           -g|--group) mapfile -t COMPREPLY < <(compgen -W "none $(agentferry groups 2>/dev/null | awk '/^    /{print $1}')" -- "$cur") ;;
           -n|--name) ;;
           *) mapfile -t COMPREPLY < <(compgen -W "-g -n -p --dry-run" -- "$cur") ;;
         esac ;;
    logs) [[ $prev == -n ]] && return
          mapfile -t COMPREPLY < <(compgen -W "$(_agentferry_names) -n --full" -- "$cur") ;;
    events) [[ $prev == -n ]] && return
            mapfile -t COMPREPLY < <(compgen -W "-n -f --follow --json" -- "$cur") ;;
    inspect|attach|stop|phone) mapfile -t COMPREPLY < <(compgen -W "$(_agentferry_names)" -- "$cur") ;;
    desk) mapfile -t COMPREPLY < <(compgen -W "$(_agentferry_names) --here -f" -- "$cur") ;;
  esac
}
complete -F _agentferry agentferry

_handoff() {
  local cur=${COMP_WORDS[COMP_CWORD]}
  if (( COMP_CWORD == 1 )); then
    mapfile -t COMPREPLY < <(compgen -W "phone desk --help --version" -- "$cur"); return
  fi
  mapfile -t COMPREPLY < <(compgen -W "$(_agentferry_names) -f --force $([[ ${COMP_WORDS[1]} == desk ]] && echo --here)" -- "$cur")
}
complete -F _handoff agentferry-handoff
