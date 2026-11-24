# RECIPE

mod가 기대는 것과, 컴퓨터마다 따로 해야 하는 일을 적었어요. 없는 도구는 해당 기능만 조용히 빠져요(앱이 죽지 않아요).

## 컴퓨터마다 따로 해야 하는 것

1. **GitHub CLI**: `gh auth login`. 계정이 여럿이면 모두 로그인해 두세요. PR 패널은 `gh`에 로그인된 계정(`~/.config/gh/hosts.yml`)을 읽고, 패널 위쪽 계정 선택으로 바꿔요. 고른 계정이 저장소를 못 보면 "다른 계정을 골라 보세요" 화면이 나와요.
2. **ntfy 알림**: 설치 스크립트가 `mods/ntfy-notify/config.js`에 새 토픽을 만들어요. 휴대폰 ntfy 앱에서 그 토픽을 구독하면 돼요. 토픽을 아는 사람은 누구나 알림을 볼 수 있으니 공유하지 마세요. 알림이 필요 없으면 mod 폴더를 지우세요.
3. **Jenkins `jk`** (사내 빌드를 볼 때만): `jk`를 설치하고 설정(`~/.config/jk/config.yaml`, 인증 환경변수)을 해 두세요. 아래 "jk" 참고.
4. **Claude Code 상태줄** (선택): 아래 "사용량" 참고.
5. **에이전트 복원(revive)**: `node`(20+)가 있어야 해요. 설치 스크립트가 `node ~/.config/herdr-app/mods/revive/revive.mjs install`을 돌려요. 없었다면 node를 깐 뒤 직접 돌리세요. 설치 전부터 떠 있던 Claude 세션은 `revive.mjs adopt`로 한 번 기억시켜요. 아래 "revive" 참고.

## mod별 요구 사항

### ray-usage (하단 사용량)
- **Claude(+Fable)**: Claude Code에 로그인돼 있어야 해요. macOS 키체인의 `Claude Code-credentials` 토큰(없으면 `~/.claude/.credentials.json`)으로 `api.anthropic.com/api/oauth/usage`를 5분에 한 번 불러요. 토큰은 Anthropic으로만 보내고 저장·출력하지 않아요. 비공식 API라 형식이 바뀌거나 429로 거절될 수 있어요. 거절되면 마지막 값을 유지하고 1분 뒤 다시 시도해요.
- **Claude 대체 경로**: API가 안 될 때를 위해 `~/.claude/.last-statusline.json`을 읽어요. Claude Code는 한도(`rate_limits`)를 상태줄 명령에만 넘겨주니, `~/.claude/settings.json`의 `statusLine.command`가 입력을 그 파일에 저장하도록 감싸야 해요. 예:
  ```sh
  bash -c 't="$HOME/.claude/.last-statusline.json"; tmp="$t.$$"; cat > "$tmp"; <원래 상태줄 명령> < "$tmp"; mv "$tmp" "$t"'
  ```
- **Codex**: `codex`가 설치·로그인돼 있으면 `codex app-server`에 현재 한도를 물어요(토큰은 직접 읽지 않아요). 실패하면 세션 로그의 마지막 기록을 써요(`sqlite3` 있으면 더 빨라요).
- **Antigravity**: `agy` 상태줄이 한도를 넘겨주는데, Claude처럼 `~/.gemini/antigravity-cli/settings.json`의 `statusLine.command`를 `~/.gemini/antigravity-cli/.last-statusline.json`에 저장하도록 감싸야 해요. 없으면 agy-hud 플러그인의 캐시(`~/.cache/agy-hud/quota_cache.json`)를 써요.
- **Grok**: `~/.grok/logs/unified.jsonl`의 마지막 `billing: fetched credits config` 줄(주간 사용률)과 `~/.grok/sessions`의 최근 7일 통계를 읽어요. Grok을 띄우거나 `/usage`를 열 때만 갱신돼요.
- 하단 칩에 무엇을 보일지는 사용량 창의 카드 체크박스로 골라요.

### ray-jenkins (빌드)
- `jk`는 로그인 대화형 셸(`$SHELL -lic`)로 실행해요. 앱 환경에는 `.zshrc`의 `JENKINS_*` 같은 값이 없을 수 있어서요. 그러니 **새 대화형 셸에서 `jk list`가 되어야** 해요.
- `jk`가 없으면 빌드 패널 버튼과 하단 Jenkins 알림이 사라져요(`shared("ray.jenkins.available")`가 false).
- 하단 표시줄에서는 숨겨 뒀지만(1px 블록) 완료·실패 알림은 계속 보내요.

### ray-prs (PR)
- `gh` 필요. 작성자 아바타는 GitHub 공개 주소에서 받아 `~/.config/herdr-app/ray-prs/avatars/`에 저장해요(로그인 불필요).

### ray-sidebar (사이드바)
- **스페이스 로고 이미지 고르기**는 macOS에서만 `osascript`(파일 선택 창)와 `sips`(128px로 줄이기)를 써요. 다른 OS에서는 이미지 파일을 창에 끌어다 놓기만 돼요.
- 사이트 아이콘 가져오기는 `curl`이 필요해요(macOS·Linux 기본).
- 로고 이미지는 `~/.config/herdr-app/ray-sidebar/logos/`에 복사돼요(저장소에는 없어요).

### ray-chat (대화)
- 이 패널은 `hc`가 남기는 기록이 없어서, **받는 쪽 에이전트의 세션 기록**에서 `<hc from="…">` 메시지를 읽어요. Claude Code(`~/.claude/sessions`, `~/.claude/projects`)와 Codex(`~/.codex`의 상태 DB, `sqlite3` 필요)만 읽혀요.
- 메시지는 하단에 숨은 블록(1px, `ray-chat`의 `watch` 모양)이 5초마다 읽어 `~/.config/herdr-app/ray-chat/log.json`에 쌓아요. 이 블록을 레이아웃에서 지우면 패널을 닫아 둔 동안의 메시지를 놓쳐요.
- "물어보기"는 4단계 빌더(시킬 에이전트 → 대상 → 요청 종류 → 작성)예요. 대상 목록은 `knownAgents()`로 설치된 에이전트 프로그램을, `hc templates`로 역할 템플릿을 보여요. 요청 종류(물어보기·리뷰·다른 의견·작업 맡기기)마다 지시문이 달라요(`prompt.js`).
- 메시지는 `rich.js`(마크다운 해석)와 `markdown.js`(그리기)로 직접 그려서, 글자를 드래그로 선택할 수는 없고 메시지마다 복사 버튼이 있어요.

### ray-mods (Mods 패널)
- 목록은 `mods/` 폴더, `installed.json`(Herdr 기본 mod), 지금 레이아웃과 `keys.json`에서 쓰는 곳을 읽어 만들어요.
- **출처와 업데이트**: `~/.config/herdr-app/ray-mods/registry.json`에 mod별 GitHub 저장소(`owner/repo`, `mods/<이름>`)와 설치한 커밋을 기록해요. 업데이트는 `gh`로 그 폴더의 최신 커밋을 받아 교체하고, 기존 폴더는 `.install-spare/old-…`에 두고, `herdr-app check`가 실패하면 되돌려요. `gh`에 저장소를 볼 수 있는 계정이 로그인돼 있어야 해요(저장소 주인 이름과 같은 계정을 먼저 써요).
- **끄기**: Herdr에 mod를 끄는 스위치가 없어서, 지금 레이아웃에서 그 mod의 블록을 `hidden`으로 숨기고 `keys.json`에서 그 mod의 단축키를 치워 기록해 둬요. 켜면 돌려놔요.
- **삭제**: 폴더를 `.install-spare/trash-…`로 옮겨요. 레이아웃이 쓰는 mod는 지우지 않아요.
- `ops.sh`가 파일 작업(목록, 지문, 받기, 설치, 되돌리기, 휴지통)을 맡아요. macOS와 Linux의 `stat` 둘 다 써요.

### agent-dash
- `python3`가 있어야 해요. 컴퓨터 안에서 작은 웹 서버를 띄우고, 접속 정보는 `mods/agent-dash/.web/`에 매번 새로 만들어져요(저장소에 없어요).

### ray-locale (번역)
- 다른 mod는 폴더 밖 파일을 못 가져와서, 번역 파일을 각 mod의 `i18n/`에 복사해 둬요. 번역을 고치면 `ray-locale/locales/ko.js`를 고치고 `sh mods/ray-locale/sync.sh`를 돌리세요.

### revive (에이전트 복원, 외부 mod)
- 출처: [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive) (MIT, `mods/revive/LICENSE`). 직접 고치지 말고 Mods 패널에서 출처로 업데이트해요. 업데이트한 뒤엔 `node ~/.config/herdr-app/mods/revive/revive.mjs install`을 다시 돌려야 훅이 새 버전을 가리켜요.
- 기록: 에이전트의 `SessionStart` 훅이 세션 ID·폴더를 터미널 라벨(`revive.*`)에 남겨요. `/exit`·Ctrl+C로 직접 끄면 `SessionEnd` 훅이 지워요. 신호로 죽은 것(코어 재시작·재부팅)은 남아요.
- 복원: `~/.zshrc` 블록이 새 셸의 첫 프롬프트에서 `claude --resume <id>` 등을 실행해요. 자동이 싫으면 셸에 `REVIVE_AUTO=0`, 터미널 하나만 끄려면 `revive.mjs auto <t> off`. 수동은 `⌘⌥R`(`cmd-shift-r`은 agent-restart-all이 써서 바꿨어요).
- 앱 창만 껐다 켜면 코어가 터미널을 살려 두므로 할 일이 없어요. 코어가 터미널을 잃었을 때만 동작해요.
- `REVIVE_DEBUG=1`이면 새 셸에서 왜 되살렸는지/안 했는지 말해 줘요. `revive.mjs doctor`로 설치 상태를 봐요.

## 레이아웃을 고칠 때 주의

- mod 폴더는 앱이 처음 보는 순간 `mod.json`(특히 `place: "none"`)을 읽어요. 폴더를 통째로 옮겨 넣을 때는 반쯤 복사된 상태가 보이지 않게 같은 디스크에서 `mv`로 넣으세요(`install.sh`가 그렇게 해요).
- mod 안에서 `cx`를 나중에 쓰려고 저장하지 말고, `render` 안에서 `cx.notify()`를 부르지 마세요(오류가 나요).
