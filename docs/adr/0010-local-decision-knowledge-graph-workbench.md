---
status: accepted
---

# 로컬 의사결정 지원 온톨로지·지식그래프 (`Work` → `work-md` → `decision.db`) 3계층 경계

집행부가 축적한 Google Drive `Work` 폴더(단체협약, 별도합의, 임금협약, 노사협의회, 고용노동부 지침, 원청교섭·병가차별·연차수당·임금교섭·기간제 사건 자료 등)는 기밀 전략, 상대방 제출 서증, 실명이 혼재되어 있으므로 공개 정적 포털(`_site/`)이나 클라우드 협업 앱(`apps/committee`)에 올릴 수 없다. 또한 원본 바이너리(`.pdf`, `.hwp`)를 의사결정 엔진이 매번 직접 파싱하면 속도가 느리고 오탈자 교정·수기 보강 내역을 추적하기 어렵다. 이에 ① **읽기 전용 원본(`WORK_RAW_ROOT`, 기본 `G:\내 드라이브\Work`)**, ② **사람이 직접 읽고 편집하는 정본 메타데이터 MD 볼트(`WORK_MD_ROOT`, 기본 `G:\내 드라이브\work-md`)**, ③ **언제든 재현 가능한 파생 SQLite+FTS5 읽기 모델(`data/local/decision.db`)**의 3계층 구조를 채택하고, `127.0.0.1:8790` 로컬 웹 상황실과 `stdio` 로컬 MCP 서버로만 노출한다.

## Considered Options

- **원본 PDF/HWP를 직접 SQLite에 파싱 적재**: 별도 볼트 폴더가 없어 단순하지만, PDF 오탈자 교정·스캔본 요약·수동 링크·후속조치 관리를 DB/숨김 JSON으로만 다뤄야 해 비개발자 가독성과 AI 에이전트 협업성이 떨어진다.
- **클라우드 Vector DB / 외부 GraphRAG API 상시 연동**: 자연어 검색 편의성은 높으나 노조 교섭 전략·미공개 서증·인명 PII가 외부 서버로 전송될 위험과 상시 비용이 발생한다.
- **`data/local/union.db` 단일 파일에 KG 테이블 병합**: DB 파일이 하나이지만 대량 문서 청크·FTS5 재구축이 조합원·회계 정본 트랜잭션과 결합되고, `union.db`가 없는 환경에서 의사결정 도구를 단독 실행하기 어렵다.

## Consequences

- `WORK_RAW_ROOT`는 `distill` 단계에서 **철저히 읽기 전용**으로만 접근하며, 이미 정제된 `.md`가 존재하는 문서는 원본 `.pdf`/`.hwp`와 짝지어 본문 손실 없이 YAML Frontmatter만 결합하고, 단독 `.pdf`만 `pdfjs-dist` 한글 좌표 리플로우로 `<!-- page: N -->` 마커와 함께 추출한다.
- `WORK_MD_ROOT`의 `_cases/*.md`(사안 마스터·후속조치·오탐 억제)와 `reviewStatus: curated` 문서는 유일한 쓰기 정본(CQRS Write Root)이며, `distill` 재실행 시에도 덮어쓰지 않고 보호한다.
- `data/local/decision.db`는 `drizzle/decision/` 마이그레이션으로 독립 관리되는 파생 읽기 모델(CQRS Read Model)이다. 기존 `migrateSqlite(client, 'drizzle')`는 하위 디렉터리를 무시하므로 `union.db`와 완전히 격리된다.
- `Decision` 컨텍스트는 `Organization`·`Accounting`·`Archive`의 정본을 읽기 전용 ACL(`UnionRepositories`, `ContentSource`)로만 참조하며(`union.db` 미존재 시에도 빈 DB를 자동 생성하지 않고 독립 실행), `op_committee` 브리프에서는 `summarizeOrganQuorum`을 통해 `OP_COMMITTEE` 의결위원 과반 정족수와 감사 배석자(`observer`, 비정족수) 수를 자동 표기한다.
- `data/local/decision.db`와 `reports/decision/`은 `.gitignore` 및 `.githooks/pre-push`에 의해 Git 추적에서 전면 격리되며, 로컬 웹 서버는 `127.0.0.1` 루프백만 허용하고 브리프 출력·MCP 응답은 기본적으로 실명·연락처 마스킹(`redactPii`)을 지원한다.

## Phase 1 Evolution (2026-12-23)

- **비공개 클라우드 Read-Only 전환**: `plu-decision.pages.dev`는 열람·4모드 브리프·최종 동기화 시각 표시 전용이며, 서버 라우터(`mode: 'cloud'`)가 모든 쓰기·관리 경로를 `403 Forbidden`으로 차단한다.
- **`.md` 단일 SSOT 날짜 확정 및 `sha256` 승계**: `reviewStatus: 'curated'`를 본문 교정 보호 전용으로 한정하고 수동 날짜 확정을 개별 `.md` frontmatter(`dateStatus: 'confirmed' | 'confirmed_undated'`)에 저장한다. `distill --force` 및 파일명 변경 시 `role ∈ {'primary_text', 'original'}` 지문 유일 일치로 확정 날짜를 승계한다.
- **미사용 `event` 제거·3계층·Slot 1 `SUPERSEDES`·2단계 억제**: 사멸 `event` 노드 생성을 삭제하고, 복합 규칙 기반 3계층(`core`/`supporting`/`archive`), 처우 시계열(Slot 1) 자동 `SUPERSEDES`(중간 억제 시 `ambiguous` 공존), 단체협약 `AMENDS_NORM` 날짜순 정렬, 사안 파일 명시 `CONFLICTS_WITH`(`COMPLIANCE_GAP`) 병렬 비교를 적용한다.
- **로컬 3프로세스 협력 락 및 단방향 증분 D1 동기화**: 웹·T3 MCP·CLI 쓰기는 `data/local/.decision-write.lock`과 SQLite WAL/`busy_timeout=5000`으로 직렬화한다. 클라우드 푸시는 `METHOD+PATH` HMAC-SHA256, `schemaVersion: 2` 선검증(`409`), `sync_token` 전량 업서트 2-쿼리 정리, post-redaction `content_sha256` 문서 단위 원자 청크 교체(`docs` 선행 → `chunks` 후행)를 따른다.
- **2단계 의미 감사 게이트 (`decision:audit`)**: 볼트 무결성(Stage 1)에 더해 `danglingEdges`, `frontmatterDateMismatches`, `supersedesCycles`, `treatmentScopeViolations` 치명 불변식을 검증한다.
