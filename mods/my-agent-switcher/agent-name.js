// 에이전트 이름: 탭 이름 → 터미널 제목 → 프로그램 이름.
// herdr를 import하지 않는 순수 함수만 둔다.

const EFFORTS = "none|minimal|low|medium|high|xhigh|max";
const CONTEXT_PART = /^Context \d+% used$/;
const MODEL_PART = new RegExp(`^\\S+ (${EFFORTS})$`);
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-/;

/** 제목 앞의 장식 기호(스피너 글자, 이모지 등)를 뗀다. */
export function stripDecoration(text) {
  return (text ?? "").replace(/^[^\p{L}\p{N}[(]+/u, "").trim();
}

const lastSegment = (path) => (path ?? "").replace(/\/+$/, "").split("/").pop();

/** "제목 | 모델 effort | Context N% used" 꼴에서 제목만 남긴다(Codex). */
function dropStatusParts(title) {
  return title
    .split(" | ")
    .filter((part) => !CONTEXT_PART.test(part) && !MODEL_PART.test(part) && !THREAD_ID.test(part))
    .join(" | ");
}

/** "<앱> - <이름> - <폴더>" 꼴에서 이름만 남긴다. 이름이 아직 없으면 "". */
function dropAppAndFolder(title, program) {
  const parts = title.split(" - ");
  if (parts.length < 2) return title;
  const head = parts[0].toLowerCase();
  const isApp = parts[0].length <= 3 || head === program?.name?.toLowerCase() || head === program?.key;
  if (!isApp) return title;
  return parts.length >= 3 ? parts.slice(1, -1).join(" - ") : "";
}

/** 터미널 제목이 대화를 가리키면 그 이름, 폴더·경로·프로그램 이름뿐이면 "". */
export function titleName(agent, cwd) {
  const program = agent.program;
  // 경로는 장식 기호를 떼기 전에 본다("~/dev/ray"의 "~/"도 기호라서 떼인다).
  if (/^[~/]/.test((agent.title ?? "").trim())) return "";
  const name = dropAppAndFolder(dropStatusParts(stripDecoration(agent.title)), program).trim();
  if (!name) return "";
  const address = agent.address ?? "";
  const lower = name.toLowerCase();
  const says =
    name !== address &&
    name !== address.split("/").pop() &&
    !(cwd && name === lastSegment(cwd)) &&
    !/^[~/]/.test(name) &&
    !name.includes("@") &&
    lower !== program?.name?.toLowerCase() &&
    lower !== program?.key;
  return says ? name : "";
}

/** tab: 그 에이전트의 탭(TabInfo) 또는 없음. cwd: 그 pane의 현재 폴더 또는 없음. */
export function agentName(agent, tab, cwd) {
  if (tab?.named && tab.name) return tab.name;
  return titleName(agent, cwd) || agent.program?.name || agent.app || agent.address;
}
