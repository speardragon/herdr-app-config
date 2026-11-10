// 경로 계산. herdr를 import하지 않는 순수 함수만 둔다.

/** 모든 공백 문자(스페이스, 탭, 줄바꿈)를 뺀 새 문자열. */
export function removeWhitespace(text) {
  return (text ?? "").replace(/\s+/g, "");
}

const unquote = (text) => {
  const m = /^(["'])(.*)\1$/.exec(text);
  return m ? m[2] : text;
};

const join = (base, rest) => `${base.replace(/\/+$/, "")}/${rest.replace(/^\.\//, "")}`;

/**
 * 열 경로. 입력이 비어 있으면 기본 위치(defaultDir), 그것도 없으면 홈.
 * "~"는 홈으로 바꾸고, 상대 경로는 기본 위치를 기준으로 한다.
 */
export function resolveTarget(input, defaultDir, home) {
  const base = defaultDir || home || "/";
  const text = unquote((input ?? "").trim());
  if (!text) return base;
  if (text === "~") return home || base;
  if (text.startsWith("~/")) return join(home || base, text.slice(2));
  if (text.startsWith("/")) return text;
  return join(base, text);
}
