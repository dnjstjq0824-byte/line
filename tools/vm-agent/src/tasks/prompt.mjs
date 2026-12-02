// CLI에게 주는 지시문. 규칙은 러너도 따로 지킨다(금지 경로 검사·커밋·푸시는 러너 몫).
export function taskPrompt({ project, request, plan, context, readOnly, testFailure }) {
  const rules = [
    `너는 프로젝트 "${project.display_name}"(${project.slug})의 개발 담당이다. 현재 폴더가 작업용 git worktree다.`,
    '- 이 폴더 밖의 파일은 읽거나 바꾸지 마라.',
    '- .env, 키 파일, 인증서 같은 비밀 파일은 열지도 바꾸지도 마라.',
    '- git commit / push / 브랜치 변경은 하지 마라(러너가 한다).',
    '- 패키지를 새로 설치해야 하면 이유를 답에 적고, 꼭 필요할 때만 설치하라.',
    readOnly ? '- 이번 요청은 질문이다. 파일을 바꾸지 말고 코드를 읽고 답만 하라.' : '- 바꾼 뒤 가능한 범위에서 테스트·빌드로 확인하라.',
    '- 끝나면 무엇을 왜 바꿨는지 한국어로 5줄 이내로 요약하라.',
  ];
  const parts = [rules.join('\n')];
  if (context) parts.push(context);
  if (plan && plan.instruction && plan.instruction !== request) {
    parts.push(`오케스트레이터 계획:\n${plan.instruction}${plan.checks ? `\n확인할 것: ${plan.checks}` : ''}`);
  }
  if (testFailure) parts.push(`직전 시도 뒤 테스트가 실패했다. 이 실패부터 고쳐라:\n${testFailure}`);
  parts.push(`요청: ${request}`);
  return parts.join('\n\n');
}
