set shell := ["sh", "-cu"]

default:
    @just --list

# 로컬 기본 검증 (타입체크, 단위 테스트, 프로덕션 빌드)
check:
    npm run typecheck
    npm test
    npm run build

# GitHub Actions windows-latest에서 무설치 standalone zip 패키징 + 실행 검증
win-verify ref="":
    #!/usr/bin/env bash
    set -euo pipefail
    branch="{{ref}}"
    if [ -z "$branch" ]; then branch="$(git branch --show-current)"; fi
    prev_id="$(gh run list --workflow windows-release.yml --branch "$branch" --limit 1 --json databaseId --jq '.[0].databaseId // ""')"
    echo "▶ windows-release.yml 실행 요청 (branch: $branch)"
    gh workflow run windows-release.yml --ref "$branch"
    run_id=""
    for _ in $(seq 1 30); do
      cur_id="$(gh run list --workflow windows-release.yml --branch "$branch" --limit 1 --json databaseId --jq '.[0].databaseId // ""')"
      if [ -n "$cur_id" ] && [ "$cur_id" != "$prev_id" ]; then
        run_id="$cur_id"
        break
      fi
      sleep 2
    done
    if [ -z "$run_id" ]; then
      echo "오류: 새로 시작된 워크플로 run을 찾지 못했습니다." >&2
      exit 1
    fi
    echo "▶ 실행 감시 시작: run #$run_id"
    if ! gh run watch "$run_id" --exit-status; then
      echo "▶ 실패 로그:" >&2
      gh run view "$run_id" --log-failed >&2 || true
      exit 1
    fi

# 가장 최근 성공한 Windows standalone zip 아티팩트 내려받기
win-download out="dist/windows-artifact" run_id="":
    #!/usr/bin/env bash
    set -euo pipefail
    rid="{{run_id}}"
    if [ -z "$rid" ]; then
      rid="$(gh run list --workflow windows-release.yml --status success --limit 1 --json databaseId --jq '.[0].databaseId // ""')"
    fi
    if [ -z "$rid" ]; then
      echo "성공한 windows-release.yml 실행 기록이 없습니다." >&2
      exit 1
    fi
    rm -rf "{{out}}"
    mkdir -p "{{out}}"
    gh run download "$rid" --dir "{{out}}"
    echo "내려받기 완료: {{out}} (run #$rid)"
    ls -lh "{{out}}"/*

# 로컬 + Windows standalone CI 전체 검증
verify-all: check win-verify
