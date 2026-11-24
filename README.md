# herdr-app-config

내 Herdr 앱 설정 한 벌: `ray-theme` 레이아웃, 직접 만든 mod 22개, 단축키(`keys.json`), 설정(`settings.json`).
다른 컴퓨터(집)에서도 똑같이 쓰려고 모아 둔 저장소예요. Herdr 0.1.14에서 만들었고 macOS를 기준으로 해요.

## 에이전트에게: 이렇게 설치해 주세요

1. **Herdr 앱을 설치하고 한 번 실행**해 두세요. 앱 폴더(`~/.config/herdr-app`)에 `mods/`와 `layouts/`가 생겨야 해요.
2. 이 저장소를 받아요. **비공개**라서 `speardragon` 계정으로 받아야 하고, `gh`에 그 계정이 로그인돼 있어야 해요(`gh auth status`로 확인).
   ```sh
   GH_TOKEN="$(gh auth token --hostname github.com --user speardragon)" \
     git -c credential.helper= -c credential.helper='!gh auth git-credential' \
     clone https://github.com/speardragon/herdr-app-config.git ~/dev/herdr-app-config
   ```
   - `gh repo clone`이나 `git clone git@github.com:…`는 쓰지 마세요. 컴퓨터에 다른 계정의 ssh 키나 저장된 인증이 있으면 "Repository not found"로 실패해요.
   - 토큰은 이 명령에서만 쓰이고 저장되지 않아요.
3. 설치 스크립트를 실행해요.
   ```sh
   sh ~/dev/herdr-app-config/install.sh
   ```
   - mod 23개(직접 만든 22개 + 외부 `revive`), `layouts/ray-theme.json`, `keys.json`, `settings.json`을 앱 폴더에 넣어요.
   - 바꾸기 전 파일은 `~/.config/herdr-app/.install-spare/old-<시각>/`에 옮겨 둬요. 다시 실행해도 안전해요.
   - `node`가 있으면 `revive`의 훅(`~/.claude/settings.json` 등)과 `~/.zshrc` 블록도 설치해요. 바꾸는 파일은 처음 한 번 `<파일>.revive-backup`으로 남겨요.
   - 마지막에 모든 mod가 로드되는지 검사하고 `ray-theme` 레이아웃으로 전환해요. 마지막 줄에 `missing`으로 나온 도구는 선택 사항이에요.
4. **`RECIPE.md`의 "컴퓨터마다 따로 해야 하는 것"** 을 확인해서 해 주세요 (gh 로그인, ntfy 구독, 상태줄 설정 등).
5. 앱을 다시 시작하고, 이상이 없는지 확인해요.
   ```sh
   /Applications/Herdr.app/Contents/MacOS/Herdr status   # "errors": [] 여야 해요
   ```

## 들어 있는 것

| 경로 | 내용 |
|---|---|
| `layouts/ray-theme.json` | 레이아웃: 사이드바, 탭 줄 오른쪽 패널 6개, 하단 상태 표시줄 |
| `mods/` | 내가 만든 mod 22개 (아래 표). Herdr 기본 mod는 앱이 알아서 설치하니 넣지 않았어요 |
| `keys.json` | 단축키: `ctrl-tab`은 에이전트 전환기, `cmd-1…9`는 "열기", `cmd-alt-r`은 에이전트 복원(revive) |
| `settings.json` | 글꼴, 색, 소리, 텔레메트리 끔 |
| `install.sh` | 설치 스크립트 |
| `seed/ray-mods/registry.json` | Mods 패널이 업데이트를 받아 올 GitHub 출처(처음 설치할 때 한 번만 복사) |
| `RECIPE.md` | mod별 설명과, 컴퓨터마다 따로 해야 하는 것 |

### mod 한눈에 보기

| mod | 하는 일 |
|---|---|
| `ray-sidebar` | 왼쪽 사이드바: 머신 탭, 스페이스 트리, 에이전트 줄(색 표시), 스페이스 로고(이모지·글자·이미지·사이트 아이콘), 끌어서 순서 바꾸기 |
| `ray-chat` | "대화" 패널: `hc run`으로 만든 부모·자식 에이전트끼리 주고받은 메시지를 Slack처럼 모아 보고(마크다운, 복사, 안 읽음 배지), 4단계 빌더로 다른 에이전트에게 물어보기·리뷰·다른 의견·작업 맡기기 요청 |
| `ray-mods` | "Mods" 패널: 설치된 mod 목록, GitHub 출처에서 업데이트, 끄기/켜기(레이아웃 블록 숨김 + 단축키 치움), 삭제(보관 폴더로 이동) |
| `ray-prs` | "PR" 패널: 이 저장소 PR / 내 PR / 리뷰 요청, 작성자 아바타, 20개씩 페이지 |
| `ray-jenkins` | "빌드" 패널과 하단 Jenkins 알림 (`jk` 필요) |
| `ray-sessions` | "세션" 패널: 이 폴더의 Claude Code·Codex 세션 이어하기 |
| `ray-notes` | "메모" 패널: 스페이스별 Markdown 메모 |
| `ray-usage` | 하단 사용량 칩과 창: Claude(+Fable), Codex, Antigravity, Grok |
| `ray-picker` | `⌘P` 검색 창 (스페이스 로고, 에이전트 로고) |
| `ray-locale` | 한국어/영어 번역 (다른 mod가 `i18n/`을 복사해 써요) |
| `tabs-big`, `pane-big`, `agents-big`, `spaces-big`, `workspace-chrome-big`, `workspace-status-big` | 큰 글씨 버전의 기본 화면 조각 |
| `agent-dash` | 에이전트 대시보드(터미널 밖 웹 화면 포함) |
| `agent-restart`, `agent-restart-all`, `my-agent-switcher`, `open-with`, `ntfy-notify` | 에이전트 재시작(하나·전부), 전환기, 외부 앱으로 열기, 휴대폰 알림 |
| `revive` (외부: [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive), MIT) | herdr-core가 터미널을 잃었을 때(코어 재시작·재부팅) 그 자리의 Claude Code·Codex 세션을 다시 이어요. 새 셸이 뜰 때 자동으로, 또는 `⌘⌥R` 대화상자에서 골라서 |

## 저장소에 일부러 넣지 않은 것

- 개인 데이터: 앱 폴더의 `data/`(mod별 저장소), `shared.json`, 메모(`ray-notes/`), 대화 기록(`ray-chat/`), 로고·아바타 이미지 캐시
- 비밀과 mod가 혼자 쓰는 숨김 폴더: `mods/ntfy-notify/config.js`(알림 토픽), `mods/*/.*`(예: `agent-dash/.web` 웹 화면 토큰, `.me` 내 사진, `.cache`). 필요한 것은 설치할 때 컴퓨터마다 새로 만들어져요
- 앱이 다시 만드는 파일: `gpui-kit.d.ts`, `jsconfig.json`

## 고칠 때

앱 폴더에서 바로 고치고 이 저장소로 되돌려요. 번역은 `mods/ray-locale/locales/`만 고치고 `mods/ray-locale/sync.sh`를 돌리면 다른 mod의 `i18n/`에 복사돼요.

## 여러 컴퓨터에서 맞출 때

저장소가 기준이고, 컴퓨터끼리는 이 저장소를 거쳐 주고받아요. 동기화는 앱 폴더를 기준으로 저장소를 통째로 덮어쓰기 때문에 순서가 중요해요. 다른 컴퓨터에서 올린 변경을 받기 전에 동기화하면 그 변경이 사라져요.

1. **먼저 받기:** `git pull`로 다른 컴퓨터가 올린 변경이 있는지 봐요.
2. **앱에 적용:** 받은 변경을 이 컴퓨터의 앱 폴더에 반영해요. 파일을 통째로 덮어쓰지 말고 바뀐 부분만 옮겨요. 덮어쓰기 전에 `settings.json.bak-날짜`처럼 원본을 남겨요.
3. **저장소로 동기화:** 앱 폴더를 저장소로 복사하고(위 "들어 있는 것"과 "일부러 넣지 않은 것" 기준) 커밋해서 올려요.

`settings.json`의 폰트, 줌, 머신 목록처럼 컴퓨터마다 달라도 되는 값은 통째로 맞추지 말고 바뀐 줄만 옮겨요. 두 컴퓨터가 같은 파일을 각자 고쳐서 충돌하면, 한쪽에서 먼저 받아 합친 뒤에 올려요.
