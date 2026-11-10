// 앱 목록의 기본값과, 목록을 다루는 순수 함수(값을 고치지 않고 새 값을 돌려준다).
// 항목: { key, name, app, icon } — `app`은 macOS `open -a`에 넘기는 앱 이름이나
// .app 경로, `icon`은 앱 홈(~/.config/herdr-app) 기준 경로(없으면 null).
// 기본 아이콘 출처: cursor.png는 cursor.com의 apple-touch-icon,
// vscode.png와 preview.png는 설치된 앱 번들의 아이콘(.icns)을 변환한 것.

export const DEFAULT_APPS = [
  { key: "cursor", name: "Cursor", app: "Cursor", icon: "mods/open-with/cursor.png" },
  { key: "vscode", name: "VS Code", app: "Visual Studio Code", icon: "mods/open-with/vscode.png" },
  { key: "preview", name: "미리보기", app: "Preview", icon: "mods/open-with/preview.png" },
];

const MAX_DIGIT = 9;

/** 저장된 값에서 쓸 수 있는 항목만 고른다. 배열이 아니면 null(기본값을 쓴다). */
export function sanitizeApps(value) {
  if (!Array.isArray(value)) return null;
  return value
    .filter((a) => a && typeof a.key === "string" && typeof a.name === "string" && typeof a.app === "string")
    .map((a) => ({ key: a.key, name: a.name, app: a.app, icon: typeof a.icon === "string" ? a.icon : null }));
}

/** 숫자 키("1".."9")가 가리키는 순서, 없으면 -1. */
export function appIndexForDigit(text, count) {
  if (!/^[1-9]$/.test(text)) return -1;
  const index = Number(text) - 1;
  return index < Math.min(count, MAX_DIGIT) ? index : -1;
}

/** from 자리의 항목을 to 자리로 옮긴 새 목록. */
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const rest = list.filter((_, i) => i !== from);
  return [...rest.slice(0, to), list[from], ...rest.slice(to)];
}

export function removeAt(list, index) {
  return list.filter((_, i) => i !== index);
}

/** 같은 앱(app 값이 같은 것)이 있으면 바꾸고, 없으면 끝에 붙인 새 목록. */
export function upsertApp(list, entry) {
  return list.some((a) => a.app === entry.app)
    ? list.map((a) => (a.app === entry.app ? entry : a))
    : [...list, entry];
}

/** "/Applications/Google Chrome.app/" → "Google Chrome" */
export function appNameFromPath(path) {
  return (path ?? "").replace(/\/+$/, "").split("/").pop().replace(/\.app$/i, "");
}

/** 번들 안 아이콘 파일 이름: Info.plist의 CFBundleIconFile("Code" 또는 "Code.icns"). */
export function icnsFileName(iconFile) {
  const name = (iconFile ?? "").trim();
  if (!name) return null;
  return /\.icns$/i.test(name) ? name : `${name}.icns`;
}
