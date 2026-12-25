#!/usr/bin/env bash
set -eu

ui_lang=${1:-en}
settings=${2:-}
model=${3:-deepseek-flash[1m]}
effort=${4:-}
perm=${5:-}
initial_prompt=${6:-}
resume_id=${7:-}
if [[ -z "$model" ]]; then
    model='deepseek-flash[1m]'
fi
if [[ ! "$model" =~ ^deepseek-[0-9a-z]+([.-][0-9a-z]+)*(\[1m\])?$ ]]; then
    printf '%s\n' "Invalid DeepSeek model: $model" >&2
    exit 1
fi
if [[ -z "$settings" ]]; then
    compact=""
    if [[ "$model" == *"[1m]" ]]; then
        compact=',"CLAUDE_CODE_AUTO_COMPACT_WINDOW":"786432"'
    fi
    settings="{\"model\":\"$model\",\"env\":{\"ANTHROPIC_BASE_URL\":\"https://api.deepseek.com/anthropic\",\"ANTHROPIC_MODEL\":\"$model\",\"ANTHROPIC_DEFAULT_OPUS_MODEL\":\"deepseek-v4-pro[1m]\",\"ANTHROPIC_DEFAULT_SONNET_MODEL\":\"deepseek-flash[1m]\",\"ANTHROPIC_DEFAULT_HAIKU_MODEL\":\"deepseek-flash\",\"CLAUDE_CODE_SUBAGENT_MODEL\":\"deepseek-flash\"$compact}}"
fi
if ! command -v claude >/dev/null 2>&1; then
    printf '%s\n' 'DeepSeek requires Claude Code (https://claude.com/download).' >&2
    exit 1
fi
key=${DEEPSEEK_API_KEY:-}
if [[ -z "$key" ]]; then
    if [[ "$ui_lang" == ru ]]; then
        printf '%s' 'Вставьте ключ DeepSeek API и нажмите Enter: ' >/dev/tty
    else
        printf '%s' 'Paste your DeepSeek API key and press Enter: ' >/dev/tty
    fi
    IFS= read -rs key </dev/tty || exit 1
    printf '\n' >/dev/tty
fi
[[ -n "$key" ]] || exit 0
unset ANTHROPIC_API_KEY ANTHROPIC_CUSTOM_HEADERS CLAUDE_CODE_OAUTH_TOKEN
unset CLAUDE_CODE_USE_BEDROCK CLAUDE_CODE_USE_VERTEX CLAUDE_CODE_USE_FOUNDRY
export CLAUDE_CONFIG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/herdr-customs/deepseek"
export ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic
export ANTHROPIC_AUTH_TOKEN="$key" CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
unset key
args=(--setting-sources user --settings "$settings" --model "$model" --name DeepSeek)
if [[ -n "$effort" ]]; then args+=(--effort "$effort"); fi
if [[ "$perm" == "full" ]]; then args+=(--dangerously-skip-permissions);
elif [[ -n "$perm" && "$perm" != "default" ]]; then args+=(--permission-mode "$perm"); fi
if [[ -n "$resume_id" ]]; then args+=(--resume "$resume_id"); fi
if [[ -n "$initial_prompt" ]]; then args+=(-- "$initial_prompt"); fi
exec claude "${args[@]}"
