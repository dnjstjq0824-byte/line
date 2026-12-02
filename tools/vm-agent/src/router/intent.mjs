// 자연어 제어(설계서 2-1, Zero-Slash): "작업 멈춰", "지금 상태 알려줘", "깃 동기화해줘", "뭐 바뀌었어?"
// LLM을 부르지 않는 규칙 기반이다(구독 사용량 절약, 즉시 반응). 짧은 문장만 제어로 본다:
// 길거나 애매하면 일반 작업으로 처리한다("로그인 멈춤 버그 고쳐줘"는 작업).
const MAX_CONTROL_LEN = 30;

const RULES = [
  ['stop', /^(작업\s*)?(좀\s*)?(멈춰|멈춰줘|멈춰\s*줘|멈추고|중단|중단해|중단해줘|그만|그만해|스톱|취소|취소해|stop|cancel)[.!~\s]*$/i],
  ['stop', /^(지금\s*)?(하던\s*)?(거|것|작업)\s*(멈춰|중단|그만|취소)/],
  ['status', /^(지금\s*)?(작업\s*)?(상태|진행\s*상황|진행상황|어디까지|현황)(\s*(알려\s*줘|알려줘|좀|는|은|\?|봐))*[.?!~\s]*$/],
  ['status', /^(status|상태\??|뭐\s*하고\s*있어\??)$/i],
  ['sync', /^(깃|git|github|깃허브)\s*(동기화|싱크|sync|푸시|push|올려)(\s*(해|해줘|해\s*줘|좀))*[.!~\s]*$/i],
  ['sync', /^(동기화|싱크)\s*(해|해줘|해\s*줘)?[.!~\s]*$/],
  ['diff', /^(뭐|뭘|무엇이?|어떤\s*(파일|거))\s*(바뀌었어|바꿨어|고쳤어|수정했어)\??$/],
  ['diff', /^(변경|바뀐|수정된)\s*(파일|내용)\s*(보여\s*줘|보여줘|알려줘|좀)?[.?!~\s]*$/],
  ['diff', /^diff$/i],
];

const SLASH = { '/stop': 'stop', '/중지': 'stop', '/멈춰': 'stop', '/status': 'status', '/상태': 'status', '/git': 'sync', '/sync': 'sync', '/diff': 'diff' };

// Returns 'stop' | 'status' | 'sync' | 'diff' | null.
export function controlIntent(text) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  if (!t) return null;
  const slash = t.split(' ')[0].toLowerCase();
  if (SLASH[slash]) return SLASH[slash];
  if (t.length > MAX_CONTROL_LEN) return null;
  for (const [action, re] of RULES) if (re.test(t)) return action;
  return null;
}

// "@luno_dev @marketing 공통 API 맞춰줘" -> "공통 API 맞춰줘" (any leading @handles).
export function stripLeadingMentions(text) {
  return String(text || '').replace(/^(\s*@[\w.가-힣-]+\s*)+/, '').trim();
}
