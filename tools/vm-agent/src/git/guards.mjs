// 러너가 직접 지키는 안전장치(모델에 맡기지 않는다). tools/pc-agent/src/guards.mjs 와 같은 규칙.
export const DEFAULT_FORBIDDEN = ['.env', '.env.*', '**/.env', '**/.env.*', '**/*.jks', '**/*.keystore', '**/key.properties',
  '.github/workflows/**', '**/.dev.vars', '**/id_rsa*', '**/*.pem'];

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; } else re += '[^/]*';
    } else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

export function matchesAny(path, globs) {
  const p = String(path).replace(/\\/g, '/');
  return (globs || []).some((g) => globToRegExp(g).test(p));
}

const MASKS = [
  [/(password|passwd|pwd|비밀번호|비번)\s*[:=]\s*\S+/gi, '$1=***'],
  [/(api[_-]?key|api[_-]?secret|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*[\w\-.~+/=]+/gi, '$1=***'],
  [/bearer\s+[\w\-.~+/=]+/gi, 'Bearer ***'],
  [/\b(cf-bot-[A-Za-z0-9-]+|cf-token-[A-Za-z0-9-.]+|sk-ant-[A-Za-z0-9_-]+|sk-[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g, '***'],
  [/https:\/\/[^\s/@:]+(:[^\s/@]+)?@github\.com/g, 'https://***@github.com'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '***PRIVATE KEY***'],
];

export function mask(text) {
  let out = String(text ?? '');
  for (const [re, to] of MASKS) out = out.replace(re, to);
  return out;
}

const SECRET_HINT = /\b(cf-bot-[A-Za-z0-9-]{8,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

export const DIFF_LIMITS = { maxAddedLines: 5000, maxFiles: 80 };

// files: [{ path, added, deleted, binary }]. Any violation blocks commit+push.
export function checkDiff({ files, addedText = '', forbiddenPaths = [] }) {
  const globs = [...DEFAULT_FORBIDDEN, ...forbiddenPaths];
  const violations = [];
  for (const f of files) {
    if (matchesAny(f.path, globs)) violations.push(`금지 경로 변경: ${f.path}`);
    if (f.binary && !/\.(png|jpg|jpeg|webp|gif|svg|ico)$/i.test(f.path)) violations.push(`바이너리 파일: ${f.path}`);
  }
  if (SECRET_HINT.test(addedText)) violations.push('변경 내용에 비밀값 패턴이 있음');
  const added = files.reduce((n, f) => n + (f.added || 0), 0);
  if (added > DIFF_LIMITS.maxAddedLines || files.length > DIFF_LIMITS.maxFiles) violations.push(`변경이 너무 큼(${files.length}파일, +${added}줄)`);
  return { violations, added, deleted: files.reduce((n, f) => n + (f.deleted || 0), 0) };
}
