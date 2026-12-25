#!/usr/bin/env python3
"""답장 명령 최소 예시: 메시지 JSON을 stdin으로 받아 답장 텍스트를 stdout으로 출력.
실제 운용 시 이 자리에 Muse 호출 로직을 넣으면 됩니다."""
import json
import sys

m = json.load(sys.stdin)
text = (m.get("text") or m.get("body") or "").strip()
if not text:
    sys.exit(0)  # 빈 출력 = 답장 없음
print(f"네, 확인했습니다. \"{text[:50]}\" 건은 팀리더가 바로 처리하겠습니다.")
