// 앱 목록 저장(shared "open-with.apps")과 앱 등록: 앱 고르기, 아이콘 가져오기.
// 등록은 이 컴퓨터에서 osascript(앱 선택 창), defaults(Info.plist 읽기),
// sips(아이콘을 PNG로 변환)를 실행하고, 아이콘은 앱 홈의 open-with/icons에 둔다.

import { appHome, exec, shared, setShared } from "herdr";
import { DEFAULT_APPS, sanitizeApps, appNameFromPath, icnsFileName } from "./apps.js";

const KEY = "open-with.apps";
const ICON_FOLDER = "open-with/icons";
const ICON_SIDE = 128;
const CHOOSE_TIMEOUT_MS = 300_000;
const TOOL_TIMEOUT_MS = 30_000;

export function loadApps() {
  return sanitizeApps(shared(KEY)) ?? DEFAULT_APPS;
}

export function saveApps(apps) {
  setShared(KEY, apps);
}

export function resetApps() {
  setShared(KEY, null);
}

/** 등록하며 가져온 아이콘 파일을 지운다(mod 폴더의 기본 아이콘은 두고). */
export function deleteIcon(icon) {
  if (!icon?.startsWith(`${ICON_FOLDER}/`)) return;
  exec("rm", ["-f", `${appHome()}/${icon}`]).catch(() => null);
}

/** macOS의 선택 창으로 앱을 고른다. -> .app 경로, 취소하면 null. */
async function chooseApp() {
  const script = 'POSIX path of (choose file with prompt "등록할 앱을 고르세요" of type {"com.apple.application-bundle"} default location (path to applications folder))';
  const r = await exec("osascript", ["-e", "activate", "-e", script], { timeout: CHOOSE_TIMEOUT_MS });
  return r.code === 0 ? r.stdout.trim().replace(/\/+$/, "") || null : null;
}

/** 앱 번들의 아이콘을 PNG로 가져온다. -> 앱 홈 기준 경로, 못 찾으면 null. */
async function importIcon(appPath, key) {
  const info = await exec("defaults", ["read", `${appPath}/Contents/Info`, "CFBundleIconFile"], { timeout: TOOL_TIMEOUT_MS });
  const icns = info.code === 0 ? icnsFileName(info.stdout) : null;
  if (!icns) return null;
  const dir = `${appHome()}/${ICON_FOLDER}`;
  const file = `${key}-${Date.now()}.png`; // 그림은 경로로 캐시되므로 매번 새 이름
  await exec("mkdir", ["-p", dir], { timeout: TOOL_TIMEOUT_MS });
  const r = await exec("sips", ["-s", "format", "png", "-Z", String(ICON_SIDE), `${appPath}/Contents/Resources/${icns}`, "--out", `${dir}/${file}`], { timeout: TOOL_TIMEOUT_MS });
  return r.code === 0 ? `${ICON_FOLDER}/${file}` : null;
}

/** 앱을 골라 목록 항목을 만든다. -> 항목, 취소하면 null. 실패하면 던진다. */
export async function pickApp() {
  const path = await chooseApp();
  if (!path) return null;
  const name = appNameFromPath(path);
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
  const icon = await importIcon(path, key).catch(() => null);
  return { key: `${key}-${Date.now()}`, name, app: path, icon };
}
