# AI 보조 문서 작성 및 문체/언어 검수 가이드

AI 에이전트가 임원 보고서, 연구 보고서, 기획서, 대외 이메일, 발표자료를 작성하거나 편집할 때 사람처럼 매끄럽고 정확하며 의사결정에 즉시 활용 가능한 문서를 만들도록 돕는 표준 가이드와 검수 체크리스트입니다.

## 구성 파일

1. [WRITING_AND_LANGUAGE_REVIEW_GUIDE.md](WRITING_AND_LANGUAGE_REVIEW_GUIDE.md)
   - AI 문서 작성 4단계 절차, 6대 공통 작성 원칙, 대외 커뮤니케이션 톤앤매너(Trust/Connection/Impact), 6종 문서 유형별 작성 기준, 날짜/단위/번호/괄호/인용 표기 규칙, 독립 언어 검수 절차, 수정 전후 예시, 바로 쓰는 프롬프트 지시문을 정리한 본 가이드입니다.
2. [LANGUAGE_CHECKLIST.md](LANGUAGE_CHECKLIST.md)
   - 검수자용 예/아니오 질문 목록(말하는 사람 시험, 보고/연구문서, 발표 화면 개조식, 발표 스크립트/이메일, 문서 전체 일관성), 수정자 체크리스트, 완료 게이트 및 기록 양식, 6대 오류 분류(a~f) 실무 보정 예시 표입니다.
3. [GLOSSARY_TEMPLATE.md](GLOSSARY_TEMPLATE.md)
   - 프로젝트나 연구 보고서에서 동일 개념이 다른 이름으로 섞이는 것을 막기 위한 확정 용어집(`GLOSSARY.md`) 작성 템플릿입니다.

## 적용 방법

- **직접 참조**: 문서 작성이나 편집 지시 시 `WRITING_AND_LANGUAGE_REVIEW_GUIDE.md`를 함께 지정합니다.
- **에이전트 스킬 연동**: [../skills/writing-language-review/SKILL.md](../skills/writing-language-review/SKILL.md)를 Claude Code나 Codex의 `.claude/skills/`(또는 `.agents/skills/`)에 복사하면, 작성과 독립 검수(2패스) 절차가 자동으로 실행됩니다.
