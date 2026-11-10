// ntfy 설정. 토픽 이름을 아는 사람은 누구나 이 알림을 볼 수 있으니 공유하지 않는다.
export const SERVER = "https://ntfy.sh";
export const TOPIC = "CHANGE-ME-TOPIC";
// 알림을 보낼 상태. blocked: 사용자 입력·승인 대기, done: 사용자가 보지 않는 동안 작업 완료.
export const NOTIFY_ON = ["blocked", "done"];
// 같은 상태가 이 횟수만큼 연속으로 관측돼야 보낸다 (스캔 주기 2초, 깜빡임 방지).
export const CONFIRM_SCANS = 2;
export const SCAN_MS = 2000;
