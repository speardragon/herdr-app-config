# herdr-app-config

Herdr 앱 설정 한 벌: `ray-theme` 레이아웃, 직접 만든 mod, 단축키(`keys.json`), 설정(`settings.json`).
Herdr 0.1.21, macOS에서 쓰고 있어요. 앱이 이보다 오래되면 일부 mod가 로드되지 않을 수 있어요.

## 설치

1. **Herdr 앱을 설치하고 한 번 실행**해 두세요. 앱 폴더(`~/.config/herdr-app`)에 `mods/`와 `layouts/`가 생겨야 해요.
2. 이 저장소를 받아요. 위치는 어디든 돼요(앱 폴더 안만 아니면 돼요).
   ```sh
   git clone https://github.com/speardragon/herdr-app-config.git ~/dev/herdr-app-config
   ```
3. 설치 스크립트를 실행해요.
   ```sh
   sh ~/dev/herdr-app-config/install.sh
   ```
   - mod, `layouts/ray-theme.json`, `keys.json`, `settings.json`을 앱 폴더에 넣어요.
   - **내 단축키와 설정을 지키려면** 옵션을 붙여요.

     | 옵션 | 하는 일 |
     |---|---|
     | `--keep-settings` | `settings.json`(글꼴·색·소리)을 건드리지 않아요 |
     | `--keep-keys` | `keys.json`(단축키)을 건드리지 않아요. 패널을 여는 단축키는 빠지지만 버튼으로는 다 열려요 |
     | `--keep-mine` | 위 둘 다 |

   - 바꾸기 전 파일은 `~/.config/herdr-app/.install-spare/old-<시각>/`에 옮겨 둬요. 되돌리려면 거기서 다시 옮기면 돼요. 다시 실행해도 안전해요.
   - 마지막에 모든 mod가 로드되는지 검사하고 `ray-theme` 레이아웃으로 전환해요.
   - 마지막에 `missing`으로 나오는 도구는 선택 사항이에요. 어떤 기능이 빠지는지 같이 알려 줘요.
4. 앱을 다시 시작하고 확인해요.
   ```sh
   herdr-app status   # "errors": [] 여야 해요
   ```
5. 필요한 것만 **`RECIPE.md`의 "컴퓨터마다 따로 해야 하는 것"** 을 따라 해요 (gh 로그인, ntfy 구독 등).

새 버전을 받으려면 `git pull` 뒤에 `install.sh`를 다시 실행해요.

### 없어도 되는 것

아래 mod는 도구나 계정이 없으면 해당 버튼·칩만 조용히 빠져요. 앱은 그대로 돌아가요.

| mod | 필요한 것 | 없으면 |
|---|---|---|
| `ray-jenkins` | 사내 Jenkins용 `jk` CLI | 빌드 패널과 Jenkins 칩이 안 보여요. 쓸 일이 없으면 무시해도 돼요 |
| `ray-prs`, `pane-big`의 PR 칩 | `gh` 로그인 | PR 목록과 PR 칩이 비어요 |
| `ray-usage` | Claude Code·Codex 등 각 에이전트 로그인 | 그 에이전트의 사용량이 안 나와요 |
| `ntfy-notify` | 휴대폰 ntfy 앱에서 토픽 구독 | 알림만 안 와요 |
| `ray-sync` | 앱 폴더가 이 저장소의 작업 트리일 것 | 칩이 숨어요 (저장소 주인용이에요) |
| `agent-dash` | `python3` | 대시보드의 웹 화면이 안 떠요 |

하단 표시줄의 메뉴 칩(`ray-toggles`)에서 안 쓰는 버튼과 칩을 꺼 둘 수 있어요.

## 들어 있는 것

| 경로 | 내용 |
|---|---|
| `layouts/ray-theme.json` | 레이아웃: 사이드바, 탭 줄 오른쪽 패널 6개, 하단 상태 표시줄 |
| `mods/` | 직접 만들거나 고친 mod (아래 표). Herdr 기본 mod는 앱이 알아서 설치하니 넣지 않았어요 |
| `keys.json` | 단축키: `ctrl-tab`은 에이전트 전환기, `cmd-1…9`는 "열기" |
| `settings.json` | 글꼴, 색, 소리, 텔레메트리 끔 |
| `install.sh` | 설치 스크립트 |
| `seed/ray-mods/registry.json` | Mods 패널이 업데이트를 받아 올 GitHub 출처(처음 설치할 때 한 번만 복사) |
| `RECIPE.md` | mod별 설명과, 컴퓨터마다 따로 해야 하는 것 |

### mod 한눈에 보기

| mod | 하는 일 |
|---|---|
| `ray-sidebar` | 왼쪽 사이드바: 머신 탭, 스페이스 트리, 에이전트·터미널 줄(색 표시, 실행 중 표시), 스페이스 로고(이모지·글자·이미지·사이트 아이콘), 끌어서 순서 바꾸기, 패널을 다른 패널에 끌어 분할로 넣기, 탭의 분할 모양 미니맵(클릭하면 별도 탭으로) |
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
| `agent-revive` | herdr-core가 터미널을 잃고 같은 주소에 새 셸을 띄우면(코어 재시작·재부팅) 하단 상태 표시줄에 "↻ 에이전트 N개 복원" 버튼을 띄워요. 누르면 목록에서 골라 그 자리의 Claude Code 세션을 `claude --resume`으로 되살려요. 자동으로 실행하지 않아요 |
| `ray-sync` | 상태 표시줄 "설정" 칩: 이 저장소와 앱 폴더의 차이를 세고, 눌러서 올리기·받기 |
| `ray-xmas` | 크리스마스 테마: 상태 표시줄의 트리 아이콘(또는 `⌘⌥X`)으로 켜고 끔. 켤 때마다 `ray-theme`에서 `layouts/ray-xmas.json`을 새로 만들어 전환 (눈, 전구, 겨울밤 배경) |
| `ray-close` | 탭·패널을 닫기 전에 묻는 확인 창(keep된 하위 에이전트는 park도 고를 수 있어요) |
| `ray-menu` | 터미널·탭 우클릭 메뉴(기본 `menu` 복제, 닫기는 `ray-close`로) |
| `ray-sidebar-footer` | 사이드바 아래 설정 아이콘 (지금 레이아웃에서는 쓰지 않아요) |
| `ray-files`, `ray-changes` | "파일" 패널(VS Code 탐색기 모양, 읽기 전용 미리보기)과 "변경" 패널(커밋 상자, 바뀐 파일, 커밋 그래프, diff) |
| `ray-procs` | "실행 중" 패널: 터미널에서 도는 명령 목록과 출력, 멈추기, 폴더와 명령을 정해 새로 실행 |
| `ray-sys` | 하단 CPU·메모리 표시 |
| `ray-toggles` | 탭 줄 버튼과 하단 칩 중 무엇을 보일지 고르는 창 |
| `ray-keys` | 하단 "키보드" 창: Tab·Space·Backspace·Enter를 포커스된 터미널에 눌러 줘요 |
| `agent-dash-web` | 단축키 하나로 에이전트 대시보드를 브라우저에서 열기 |
| `ray-prompts` | 상태 표시줄 위 프롬프트 버튼(`prompts.json`): 누르면 포커스된 터미널에 붙여 넣어요(Enter 없이) |
| `tmux-prefix`, `focus-history` | tmux식 접두 키, 포커스 기록 |

## 저장소에 일부러 넣지 않은 것

- 개인 데이터: 앱 폴더의 `data/`(mod별 저장소), `shared.json`, 메모(`ray-notes/`), 대화 기록(`ray-chat/`), 로고·아바타 이미지 캐시
- 비밀과 mod가 혼자 쓰는 숨김 폴더: `mods/ntfy-notify/config.js`(알림 토픽), `mods/*/.*`(예: `agent-dash/.web` 웹 화면 토큰, `.me` 내 사진, `.cache`). 필요한 것은 설치할 때 컴퓨터마다 새로 만들어져요
- 앱이 다시 만드는 파일: `gpui-kit.d.ts`, `jsconfig.json`

## 저장소 주인용: 내 컴퓨터끼리 맞추기

여기부터는 이 저장소에 올릴 권한이 있는 사람(주인)의 컴퓨터에만 해당해요. 설정을 받아 쓰기만 한다면 읽지 않아도 돼요. **`join.sh`는 주인의 git 계정으로 앱 폴더를 연결하니 다른 사람은 실행하지 마세요.**

**앱 폴더(`~/.config/herdr-app`) 자체가 이 저장소의 작업 트리예요.** 따로 받아 둔 사본에 복사하지 않아요. 앱 폴더에서 고치면 바로 `git status`에 잡혀요.

- `.gitignore`가 올릴 것만 골라요: 레이아웃 `ray-theme`, 직접 만든 mod, `keys.json`, `settings.json`, 이 문서와 스크립트. 앱 기본 mod·레이아웃, 앱 상태 파일, `flock-*` mod, 비밀 설정은 빠져요.
- 번역은 `mods/ray-locale/locales/`만 고치고 `mods/ray-locale/sync.sh`를 돌리면 다른 mod의 `i18n/`에 복사돼요.

### 상태 표시줄의 "설정" 칩 (`ray-sync`)

- `설정 ✓`: GitHub와 같아요. `설정 ↑N`: 이 컴퓨터에서 바뀐 파일·올리지 않은 커밋. `설정 ↓N`: 받을 커밋. `설정 !`: git 오류(마우스를 올리면 내용).
- 10초마다 `git status`, 5분마다 `git fetch`를 해요.
- 칩이 안 보이면 `herdr-app status`의 `errors`를 확인해요. 앱 폴더가 이 저장소가 아니면 칩은 숨어요.
- 누르면 바뀐 파일 목록이 떠요. 올릴 파일만 체크하고(체크를 뺀 파일은 이 컴퓨터에만 남아요) 메시지를 적고 Enter. 커밋 → 받기(`pull --rebase`) → 올리기(`push`) 순서로 해요.
- 받을 커밋이 바꾼 파일을 이 컴퓨터에서도 고쳐 둔 상태면 받지 않고 멈춰요. 받으면 실행 중인 mod가 바로 바뀌기 때문에, 섞이지 않게 먼저 그 파일을 올리거나 정리해요.

### 다른 컴퓨터를 연결할 때

**처음 설치하는 컴퓨터:** 위 "설치"대로 `install.sh`로 설치한 뒤 아래 연결을 해요.

**이미 쓰고 있는 컴퓨터(앱 폴더에 그 컴퓨터만의 수정이 있을 수 있어요):**

1. `gh`에 `speardragon` 계정이 로그인돼 있어야 해요.
2. 저장소의 `join.sh`를 받아 실행해요. 앱 폴더의 파일은 하나도 바꾸지 않고 git만 연결해요.
   ```sh
   GH_TOKEN="$(gh auth token --hostname github.com --user speardragon)" \
     gh api repos/speardragon/herdr-app-config/contents/join.sh --jq .content | base64 -d > /tmp/join.sh
   sh /tmp/join.sh
   ```
3. 마지막에 나오는 차이 목록을 보고 파일마다 정해요.
   - `M`(양쪽이 다름): 저장소 것을 쓸 거면 `git checkout -- <파일>`, 이 컴퓨터 것을 남길 거면 그대로 두고 나중에 칩으로 올려요. 둘을 합칠 거면 `git diff <파일>`을 보고 손으로 합쳐요.
   - `D`(저장소에만 있음): `git checkout -- <파일>`로 받아요.
   - `??`(이 컴퓨터에만 있음): 올릴 거면 그대로, 아니면 지우거나 `.gitignore`에 넣어요.
   - `git checkout .`, `git reset --hard`, `git stash`처럼 한꺼번에 덮는 명령은 쓰지 않아요. 그 컴퓨터만의 수정이 사라져요.
4. 그다음부터는 칩으로 맞춰요. 작업을 시작하기 전에 `↓`가 있으면 먼저 받아요.

`settings.json`의 글꼴·줌처럼 컴퓨터마다 다르게 두고 싶은 값이 있으면, 그 파일은 칩에서 체크를 빼고 올리지 않아요. 다만 다른 컴퓨터가 같은 파일을 올리면 받기가 멈추니, 그때는 바뀐 줄만 손으로 합쳐요.
