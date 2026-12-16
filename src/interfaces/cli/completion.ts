import type { CompletionShell } from "@/domain/models/intent.js";
import { editableSettings } from "@/configuration/settings.js";
import { commandNames, previewCommands, supportedOptions, valueOptions } from "./parser.js";

// Only fixed CLI vocabulary is emitted as shell syntax. Never insert project data.
function words(items: readonly string[]) {
  if (items.some((item) => !/^[a-zA-Z0-9._-]+$/.test(item)))
    throw new Error("Invalid completion word.");
  return items.join(" ");
}

const children = {
  help: [...commandNames.filter((name) => name !== "help"), "start"],
  preview: [...previewCommands],
  completion: ["bash", "zsh"],
  cache: ["list", "clean"],
  conflicts: ["add", "update"],
  create: ["registry", "plugin"],
  config: ["show", "get", "set", "unset"],
  registry: ["list", "get", "add", "set", "remove"],
};

function flagCases() {
  const cases: string[] = [];
  for (const [command, options] of Object.entries(supportedOptions)) {
    const flags = (omit: string[] = []) =>
      words([
        "--cwd",
        "--help",
        ...options.filter((name) => !omit.includes(name)).map((name) => "--" + name),
      ]);
    function add(route: string, omit?: string[]) {
      cases.push(`      ${route}|${route}:*) choices=(${flags(omit)}) ;;`);
    }
    if (command === "cache") {
      add("cache:list", ["yes", "http-only"]);
      add("cache:clean", ["json"]);
    }
    if (command === "registry" || command === "config") {
      add(command + ":get", ["yes", "dry-run"]);
      add(command === "config" ? "config:show" : "registry:list", ["yes", "dry-run"]);
    }
    if (command === "create") add("create:registry", ["type"]);
    if (command === "conflicts") add("conflicts:add", ["merge", "exclude", "registry"]);
    if (previewCommands.has(command)) add("preview:" + command, ["dry-run", "expect-plan"]);
    add(command);
  }
  return cases.join("\n");
}

export function completionScript(shell: CompletionShell) {
  const bash = shell === "bash";
  const start = bash
    ? `  local cur="\${COMP_WORDS[COMP_CWORD]}" leader=''
  COMPREPLY=()
  for ((i=1; i<COMP_CWORD; i++)); do
    word="\${COMP_WORDS[i]}"`
    : `  emulate -L zsh
  local cur="$PREFIX"
  for ((i=2; i<CURRENT; i++)); do
    word="\${words[i]}"`;
  const finish = bash
    ? `  for word in "\${choices[@]}"; do
    if [[ $word == "$cur"* ]]; then COMPREPLY+=("$leader$word"); fi
  done
}
complete -F _regpick regpick`
    : `  if (( \${#choices[@]} )); then compadd -- "\${choices[@]}"; fi
}
compdef _regpick regpick`;
  const files = bash
    ? 'if type compopt >/dev/null 2>&1; then compopt -o filenames 2>/dev/null || true; fi\n    while IFS= read -r word; do COMPREPLY+=("$leader$word"); done < <(compgen -f -- "$cur")'
    : "_files";
  return `# Regpick completion for ${shell}
_regpick() {
  local word i route='' pending='' files=0
  local -a choices
  choices=()
${start}
    if [[ -n $pending ]]; then
      if [[ $word != = ]]; then pending=''; fi
      continue
    fi
    case "$word" in
      --) return 0 ;;
      ${words(valueOptions).replaceAll(" ", "|")}) pending="$word" ;;
      -*) ;;
      *) route="\${route:+$route:}$word" ;;
    esac
  done
${
  bash
    ? `  if [[ -n $pending && $cur == = ]]; then cur=''; fi
  if [[ $cur == --*=* && -z $pending ]]; then
    pending="\${cur%%=*}"
    cur="\${cur#*=}"
    if [[ $COMP_WORDBREAKS != *=* ]]; then leader="$pending="; fi
  fi`
    : `  if [[ $cur == --*=* && -z $pending ]]; then
    pending="\${cur%%=*}"
    compset -P '*='
    cur="$PREFIX"
  fi`
}
  if [[ -n $pending ]]; then
    case "$pending:$route" in
      --type:create:plugin*) choices=(source transform resource) ;;
      --format:review*) choices=(markdown json) ;;
      --format:pack*|--format:validate*) choices=(shadcn) ;;
      --cwd:*|--candidate:*|--tsconfig:*) files=1 ;;
    esac
  elif [[ $cur == -* ]]; then
    case "$route" in
      '') choices=(--help --version --cwd --json) ;;
${flagCases()}
      *) choices=(--help) ;;
    esac
  else
    case "$route" in
      '') choices=(${words(commandNames)}) ;;
${Object.entries(children)
  .map(([name, items]) => `      ${name}) choices=(${words(items)}) ;;`)
  .join("\n")}
      config:get|config:set|config:unset) choices=(${words(Object.keys(editableSettings))}) ;;
${Object.entries(editableSettings)
  .map(([key, items]) => `      config:set:${words([key])}) choices=(${words(items)}) ;;`)
  .join("\n")}
      add|preview:add|track|preview:track|conflicts:add|list|validate|pack|pack:*|review) files=1 ;;
    esac
  fi
  if (( files )); then
    ${files}
    return
  fi
${finish}
`;
}
