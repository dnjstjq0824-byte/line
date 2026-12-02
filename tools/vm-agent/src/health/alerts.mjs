// CLI 세션 만료·유료 키 발견을 알림방에 한 번만 알린다(설계서 6-4).
// 같은 상태가 계속되면 다시 보내지 않고, 정상으로 돌아오면 "복구" 한 줄을 보낸다.
import { CLI_NAMES } from './health.mjs';

const NAME = { claude: 'Claude', gemini: 'Gemini', codex: 'Codex', muse: 'Muse' };

export function reauthHint(cli) {
  return [
    '1분 재인증:',
    '① PC PowerShell: gcloud compute ssh luno-dev-vm --zone asia-northeast3-a',
    '② sudo -iu agent',
    `③ bash ~/luno/setup-clis.sh login ${cli}`,
    '④ bash ~/luno/verify-cli-auth.sh > ~/.local/state/luno-vm-agent/health.json',
  ].join('\n');
}

// prev/next: healthNow() results. Returns messages to send (strings).
export function healthAlerts(prev, next) {
  const out = [];
  if (!next || !next.at) return out;
  for (const c of CLI_NAMES) {
    const was = prev ? prev[c] : 'UNCHECKED';
    if (next[c] === 'FAIL' && was !== 'FAIL') out.push(`[재인증 필요] ${NAME[c]} 세션 만료 또는 로그인 안 됨\n${reauthHint(c)}`);
    if (next[c] === 'OAUTH_OK' && was === 'FAIL') out.push(`[복구] ${NAME[c]} 로그인 정상`);
  }
  const paidBefore = prev ? Number(prev.paid_keys) : 0;
  if (Number(next.paid_keys) > 0 && !(paidBefore > 0)) {
    out.push(`[경고] VM에서 유료 API 키 ${next.paid_keys}건 발견 — 모든 CLI 실행을 막았습니다.\n확인: sudo -iu agent → bash ~/luno/verify-cli-auth.sh`);
  }
  return out;
}
