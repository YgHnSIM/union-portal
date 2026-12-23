# 의사결정 지원 시스템 Phase 1 개편 설계 (시계열·3계층·UX·단방향 증분 동기화)

*   **Author**: sim
*   **Status**: Proposed (Post-EGM Resolution)
*   **Date**: 2026-12-23
*   **Scope**: Phase 1 구현 명세 (Phase 2 후속 과제는 `## Future Improvements`로 분리)

--------------------------------------------------------------------------------

## Overview

우체국물류지원단 물류노동조합 집행부와 운영위원회가 현재 진행 중인 5개 핵심 쟁점 사안(`원청교섭`, `병가차별`, `연차수당`, `임금교섭`, `기간제`)의 경과·기준·조치 일정을 한 화면에서 파악할 수 있도록 의사결정 지원 시스템(`Work` → `work-md` → `decision.db` / 비공개 클라우드 `plu-decision.pages.dev`)을 개편한다.

*   **Phase 1 (본 문서의 구현 범위)**:
    *   비공개 클라우드를 열람·4모드 브리프·최종 동기화 시각 표시 전용(**Read-Only**, 모든 쓰기 `403 Forbidden`)으로 단순화하고, 로컬 웹(`127.0.0.1:8790`)과 **T3 MCP**(로컬 T3 Code 에이전트와 연동하는 stdio JSON-RPC 서버)에서 날짜 확정·오탐 숨김/복원·조치 상태 변경을 수행한다.
    *   미사용 `event` 노드 생성을 삭제하고, 복합 규칙 기반 3계층(`핵심 자료` / `보조 근거` / `참고·단순 언급`), 처우 시계열(Slot 1) 자동 `SUPERSEDES`, 단체협약 개정(`AMENDS_NORM`) 날짜순 정렬, 사안 파일 명시 `CONFLICTS_WITH`(`이행 공백 충돌`) 병렬 표기를 도입한다.
    *   수동 날짜 확정은 개별 `.md` frontmatter(`dateStatus`) 단일 정본에 저장하고, 재증류(`distill --force`)·파일명 변경 시 기존 볼트의 `rawArtifacts[].sha256` 지문으로 승계한다.
    *   2026년 5개 사안 설정(`keywords`, `bindingCaseNumbers`, `distinguishCaseNumbers`, `defaultAgendaYear`)을 `_cases/*.md`로 이관하되 기존 5개 파일의 미설정 필드는 런타임에 `DEFAULT_CASES`에서 필드별로 폴백한다.
    *   사안 화면을 「지금까지 한 일 → 현재 기준 → 앞으로 할 일」 3단 상황실로 개편하고, 4개 브리프 모드 차별화·HTML `<table>` 인쇄·UI/브리프 원시 영문 enum 제거·`ui.ts` 3모듈 축소·`sync_token` 기반 단방향 D1 증분 동기화·로컬 3프로세스 직렬화 락·`decision:audit` 2단계 의미 감사 게이트를 구현한다.
*   **Phase 2 (별도 후속 과제 — `## Future Improvements` 참조)**:
    *   모바일 비공개 클라우드의 후속조치 상태 변경(`POST /api/actions/status` + D1 `AUTOINCREMENT seq` 커서 + `DecisionService` Pull 오케스트레이션).
    *   비공개 클라우드 전체 비식별 경계 재검토 및 운영위원별 개인 PIN 세션([ADR-0008](./adr/0008-committee-deliberation-serverless-boundary.md) 패턴).
    *   수기 주장·반박 대조표 미보유 **4개 사안**(`병가차별`, `연차수당`, `임금교섭`, `기간제`)의 수기 법리 콘텐츠 및 `stub_needs_summary`(텍스트 추출 불가 스캔본 요약 대기 문서) 보강.

본 문서에서 처음 등장하는 주요 원천·역할 약어는 다음과 같다.

*   **읽기 전용 반부패 계층(Anti-Corruption Layer: `_source/`, `union.db`)**: `_source/`의 조합규약·회의록·포털 문서와 `union.db`의 재정 거래(`finance_tx`)·운영위원회 정족수(`opCommitteeQuorum`)를 의사결정 DB로 읽어 들이는 단방향 변환 경계.
*   **문서 역할/추출 보조 코드**: `op_minutes`(운영위원회 회의록), `google_shortcut`(구글 드라이브 바로가기 스텁), `stub_needs_summary`(스캔 이미지 등 텍스트 미추출 문서), `finance_tx`(재정 거래 원장 노드).

## The Problem

현재 시스템은 173개 문서에서 1,118개 노드와 1,848개 관계를 구축했지만, 운영위원회와 집행부가 의사결정 직전에 열었을 때 다음 6가지 문제가 활용도를 낮춘다.

1. **정보 과부하와 핵심 근거 혼재**: 사안 상세 화면이 직접 소속 문서(`BELONGS_TO_CASE`), 단순 키워드 교차 언급(`ADDRESSES_CASE`), 참고자료, 포스터, 날짜 미상 문서(45건)를 한 목록에 섞어 보여준다. 단순 언급(`regex_mention`)만 일괄 숨기면 근거 법령(`CITES_NORM` 404건)과 선행 판례·결정(`CITES_PRECEDENT` 83건)까지 함께 사라진다.
2. **과거 → 현재 → 예정 서사의 단절과 빈 화면**: "지금까지 한 일"(연표·공문 체인), "현재 기준"(규범·처우·판례), "앞으로 할 일"(미회신 공문·시효·후속조치)이 6개 탭에 흩어져 있다. 사안 진입 첫 화면(`2. 사안·논증`)은 수기 주장·반박 대조표가 없는 4개 사안에서 빈 대조표 경고 상자를 최상단에 노출하고, 이미 생성한 `event` 노드는 UI에서 쓰이지 않는다.
3. **현행 처우 기준과 과거 이력·충돌의 구분 부재**: 2021~2026년 협약과 판정이 시간적 대체 관계 없이 평면 나열되어, 현재 적용되는 처우 기준이 무엇인지와 기존 협약 문언이 확정 판정(예: 중노위 조정조서, 대법원 판결)과 충돌해 미이행 상태인지 한눈에 구분되지 않는다.
4. **날짜 미상 문서 보완의 막힘**: 날짜가 없는 문서(`undated` 45건)를 보완하기 위해 문서 전체를 `reviewStatus: 'curated'`로 바꾸면 원본 갱신 시 본문 재추출이 중단되고, 별도합의 조문 개정 추출이 꺼지며, 해당 문서의 연결 오탐을 `suppressEdge`로 숨길 수 없게 된다. 반대로 `auto`를 유지하면 다음 `distill` 실행 시 수동 입력 날짜가 지워진다.
5. **클라우드 무단 쓰기 경로 노출과 메타데이터 유실**: 클라우드 라우터에 권한 가드가 없어 `suppress-edge`와 전체 필드 덮어쓰기 `POST /api/actions`가 클라우드에도 열려 있다. 클라우드 `syncCommit`은 이전 `cloud_overrides`를 타임스탬프 비교 없이 매번 재적용해 최신 로컬 `_cases/*.md` 정본을 옛 모바일 상태로 되돌리며, UI에서 조치 상태를 바꿀 때 `ownerRole`·`baseDate`·`relatedDocId`가 누락되어 덮어써진다.
6. **브리프·용어·조회·확장성 부채**: 4개 브리프 모드가 정족수 1줄 외에 동일한 출력을 내고 인쇄 HTML 표가 깨지며, UI와 브리프에 내부 용어(`노드/관계`, `work-md`, `_cases/*.md`, 영문 enum)가 노출된다. `buildRebuttalMatrix`/`lookupNorms`가 O(E²) 중첩 루프이며, 2026년 5개 사안과 사건번호가 TypeScript 상수에 고정되어 있고, `ui.ts`가 2,395줄 단일 문자열로 구성되어 있다.

## Goals

*   **G1. 스크롤 전 1화면 3단 상황 파악 (Past → Now → Next)**: 5개 사안 모두에서 빈 대조표 경고 없이 상단 3줄 요약 카드와 ① 지금까지 한 일(마일스톤·공문 왕복·판정) → ② 현재 기준(현행 처우·이행 공백 충돌·핵심 요지) → ③ 앞으로 할 일(미회신·시효·후속조치) 흐름을 제공한다.
*   **G2. 복합 규칙 3계층 분리 및 근거 보존**: `핵심 자료(core)` / `보조 근거(supporting)` / `참고·단순 언급(archive)`을 분류해 기본 화면 정보량을 줄이되, 규범·협의 축 핵심 협약·성명서를 보존하고 핵심 역할 문서 발 `CITES_NORM`·`binding_ruling`/`distinguishing`/`caseNumbers` 일치 판례 누락 `0건`을 유지한다.
*   **G3. 처우 시계열 자동 대체·명시 충돌 병렬 표기 및 설명 가능성**: 처우 기준 슬롯(Slot 1)에서 파생 `SUPERSEDES`를 자동 산출하고, 단체협약 조문 개정은 기존 `AMENDS_NORM` 날짜순 정렬로, 이행 공백 충돌은 `_cases/*.md` 명시 `CONFLICTS_WITH` 병렬 표기로 제공한다. 파생·자동 연결 엣지(`SUPERSEDES`, `CONFLICTS_WITH`, `REPLIES_TO`)에는 `edge.props.derivationTrace` 근거와 로컬 1클릭 숨기기·복원을 제공한다.
*   **G4. `.md` 단일 SSOT 비파괴 날짜 확인·입력**: `undated`/`month_only` 문서를 확정 시계열에서 분리하고, 로컬 웹·T3 MCP에서 후보 날짜(`dateCandidates[]`)를 참고해 개별 `.md` frontmatter의 `dateStatus: 'confirmed' | 'confirmed_undated'`에 저장함으로써 `distill --force`·단독 내용 수정·단독 파일명 변경(`rawArtifacts[].sha256` 승계) 뒤에도 본문 재추출과 확정 날짜 보존을 함께 유지한다.
*   **G5. 로컬 쓰기·클라우드 읽기 전용 경계 및 단방향 증분 D1 동기화**: 비공개 클라우드를 열람·4모드 브리프·최종 동기화 시각(`syncedAt`) 표시 전용(모든 쓰기 `403 Forbidden`)으로 단순화한다. `sync_token` 전량 업서트와 post-redaction `content_sha256` 문서 단위 원자 교체로 미변경 문서 재푸시 시 `docs`/`chunks`/`chunks_fts` 재쓰기 `0건`을 달성하고, 로컬 3프로세스는 NTFS 락(`data/local/.decision-write.lock`)으로 직렬화한다.
*   **G6. 브리프 차별화·한국어 표준화·사안 설정 이관·감사 게이트**: 4개 브리프 모드(`negotiation`, `letter`, `hearing`, `op_committee`) 목차를 분리하고 HTML `<table>` 인쇄를 정상화한다. UI·브리프 노출 라벨에서 원시 영문 enum `0건`, 2026년 5개 사안 설정의 `_cases/*.md` 이관(기존 파일 런타임 폴백 포함), `ui.ts` 3모듈 축소(Zero-CDN·무번들러 유지), O(E) 조회 정리 및 `decision:audit` 2단계 의미 감사 게이트를 완료한다.

## Non-Goals

*   **NG1. 기존 비식별·인증 정책 변경 제외**: `union-portal` 공용 [privacy.ts](../src/domain/privacy.ts) 정책과 `apps/decision` 기존 패스코드·기본 비식별 정책 변경은 이번 범위에서 제외한다. 단, 이번에 새로 추가하는 발췌 텍스트 필드(`keyTakeaway`, `dateCandidates[].snippet`, `derivationTrace.matchedSignals`, `sender`/`receiver`)는 `--redact` 및 MCP `redactPii: true` 경로에서 즉시 마스킹한다.
*   **NG2. 나머지 4개 사안의 수기 법리 콘텐츠 정비 제외**: `병가차별`·`연차수당`·`임금교섭`·`기간제`의 수기 주장·반박 대조표 작성은 이번 범위에서 분리한다.
*   **NG3. 외부 인프라 도입 제외**: 유료 벡터 DB, Neo4j, 별도 번들러/CDN 프레임워크를 도입하지 않고 로컬 SQLite+FTS5 및 Cloudflare Pages+D1 무료 티어 단일 스택을 유지한다.
*   **NG4. Phase 1 클라우드 쓰기 제외**: Phase 1에서 비공개 클라우드(모바일)의 모든 쓰기(조치 상태 변경·날짜 입력·오탐 숨김·신규 조치 생성)를 차단하고, 후속조치 상태 변경은 Phase 2로 분리한다.

## Open Questions

미결 설계 질문 없음. 배포 전 운영 D1(`plu-decision-db`)의 레거시 `cloud_overrides` 조회·이관 절차는 `## Non-Functional Requirements` 롤아웃 1단계에 통합한다.

## Critical User Journeys (CUJs)

### CUJ 1: 운영위원이 스마트폰(읽기 전용 클라우드)에서 사안 현황과 할 일을 1화면 요약으로 확인

*   **Given**: 운영위원이 스마트폰에서 비공개 클라우드(`plu-decision.pages.dev`) 패스코드를 입력해 진입했다. `병가차별`(수기 주장·반박 대조표 미보유) 사안에는 2025 노사협정서(단시간 유급병가 30일), 2026 중노위 조정조서(사안 파일 `manualLinks`로 `이행 공백 충돌` 선언됨), 2026-12-14 미회신 촉구 공문 2건, 후속조치 1건이 등록되어 있다.
*   **When**: 종합 상황판에서 `병가차별` 카드를 확인하고 클릭해 사안 상황실로 들어간다.
*   **Then**:
    1. 상단 헤더에 최종 동기화 시각(`최종 동기화: YYYY-MM-DD HH:MM`)이 표시되고, 원시 영문 enum 및 내부 파일 경로는 노출되지 않는다.
    2. 종합 상황판 카드에 `최근 진행 / 현재 기준·충돌 / 다음 기한·미회신` 3줄 요약이 표시된다.
    3. 사안 상황실 첫 화면에 빈 주장·반박 대조표 경고 없이 ① **지금까지 한 일**(확정 시계열·공문 왕복·미회신 경과일), ② **현재 기준**(2025 협정 문언 ↔ 2026 조정조서 `이행 공백 충돌` 병렬 비교 + `[자동 추출]` 근거 펼침), ③ **앞으로 할 일**(미회신 촉구 및 후속조치 읽기 전용 표시)이 순서대로 나타난다.
    4. 보조·참고 자료는 하단 통합 분해 건수 칩으로 접혀 있으며 클릭 시 10건 단위로 펼쳐지고, 날짜 미확인 문서는 타임라인 하단 전용 바에 분리 표시된다.

### CUJ 2: 운영위원이 브리프를 생성·인쇄하고 집행부가 로컬에서 조치 상태를 변경·반영

*   **Given**: 운영위원이 스마트폰 클라우드에서 `임금교섭` 사안을 열고, 집행부는 노트북 로컬 웹에서 동일 사안의 후속조치(`ownerRole`, `baseDate`, `relatedDocId` 보유) 상태를 변경하려 한다.
*   **When**: 운영위원은 브리프 탭에서 `운영위 상정` 모드로 브리프를 생성하고, 집행부는 로컬 웹(`127.0.0.1:8790`)에서 후속조치 상태를 `진행 중`에서 `완료`로 바꾼 뒤 `decision:push`를 실행한다.
*   **Then**:
    1. `운영위 상정` 브리프는 `교섭 대비`·`공문 작성`·`심문회의` 모드와 구분되는 의결 중심 목차로 출력되며, 인쇄 미리보기에서 HTML `<table><thead><tbody>` 요소로 렌더링된다.
    2. 클라우드 화면에는 신규 조치 추가·상태 변경·날짜 입력·오탐 숨기기 버튼이 표시되지 않으며, 해당 API 직접 호출 시 서버가 `403 Forbidden`을 반환한다.
    3. 로컬 `POST /api/actions/status` 부분 패치 시 `ownerRole`·`baseDate`·`relatedDocId`가 유지되고, `decision:push` 완료 후 클라우드 헤더의 최종 동기화 시각과 조치 상태가 갱신된다.

### CUJ 3: 집행부가 로컬 웹 또는 T3 MCP에서 날짜를 보완하고 단독 수정·이름변경 뒤에도 유지

*   **Given**: `work-md`에 날짜 미상(`undated`) 핵심 문서와 원래 날짜가 없는 포스터/참고자료가 섞여 있다.
*   **When**: 집행부가 로컬 웹(`127.0.0.1:8790`)의 `날짜 미확인 문서` 대기열 또는 T3 MCP(`kg_list_undated_docs`, `kg_set_doc_date`)에서 미리보기와 후보 날짜(`dateCandidates[]`)를 확인해 핵심 공문에는 `2026-12-17`(`exact_day`, `confirmed`)을, 참고 포스터에는 `상시·날짜없음 확정`(`confirmed_undated`)을 입력한다. 이후 다음 두 시나리오를 각각 실행한다.
    *   **시나리오 A (내용만 수정 + 파일명 유지)**: Google Drive 원본 본문을 수정하고 `decision:distill --force`·`decision:sync`를 실행한다(`docId` 일치 승계).
    *   **시나리오 B (내용 동일 + 파일명 변경)**: Google Drive 원본 파일명만 변경하고 `decision:distill --force`·`decision:sync`를 실행한다(`role ∈ {'primary_text', 'original'}` 한정 `rawArtifacts[].sha256` 유일 일치 승계).
*   **Then**:
    1. 확정 날짜는 개별 `docs/**/*.md` frontmatter 한 군데에만 저장되며(`reviewStatus: 'auto'` 유지 시 본문 재추출 계속 가능), `dateStatus: 'confirmed_undated'` 문서는 날짜 미확인 대기열에서 제거된다.
    2. 시나리오 A와 B 모두에서 본문은 최신 원본으로 재추출되면서 수동 확정한 날짜와 `confirmed_undated` 상태가 유지된다. 시나리오 B에서 볼트에 남은 구 경로 `.md`는 `decision:audit`가 고아 후보로 경고한다.
    3. 동일 회차에 내용 수정과 파일명 변경이 **동시에** 일어나면 `docId`와 `rawArtifacts[].sha256`가 모두 달라지므로 자동 승계가 중단되며 `decision:audit`가 재확인 대상으로 보고한다.

### CUJ 4: 집행부가 자동 산출된 처우 대체 또는 자동 연결 오탐을 숨기고 복원

*   **Given**: 노트북 로컬 웹 또는 T3 MCP에서 Slot 1 처우 `SUPERSEDES` 또는 자동 연결(`REPLIES_TO` 등) 중 오탐 1건이 발견되었다.
*   **When**: 집행부가 `[자동 추출]` 근거(`edge.props.derivationTrace`)를 확인한 뒤 로컬에서 `잘못 연결된 항목 숨기기`(`suppressEdge`)를 실행하고, 이어서 숨김 목록에서 복원(Undo)한다.
*   **Then**:
    1. 숨기기 직후 2단계 억제 파이프라인이 재실행되어 해당 엣지가 제외되고 이전 처우가 `현행 기준(core)`으로 복원되며, 억제 ID가 `_cases/*.md`의 `suppressedEdgeIds`에 저장된다.
    2. 복원 클릭 시 `_cases/*.md`에서 해당 억제 ID가 제거되고 원래 연결과 대체 상태가 되돌아가며, `decision:audit`에서 고아 억제 ID(`staleSuppressedEdgeIds`)가 `0건`으로 확인된다.

## Technical Plan (Architecture)

### 1. 전체 계층 및 쓰기 경계 구조

[ADR-0001](./adr/0001-static-local-first-cloud-ready.md), [ADR-0004](./adr/0004-typescript-single-stack.md), [ADR-0005](./adr/0005-sqlite-source-of-truth-with-sync-adapters.md), [ADR-0010](./adr/0010-local-decision-knowledge-graph-workbench.md)의 순수 도메인·단방향 동기화 원칙을 유지한다. 로컬 3프로세스 쓰기는 Google DriveFS 외부 NTFS 경로의 협력 락으로 직렬화하고, 클라우드는 읽기 전용으로 고정한다.

```text
[Google Drive Work (읽기 전용 원본)]
        │  distill (원본 추출 + 기존 볼트 rawSha256 날짜 승계 + dateCandidates[])
        ▼
[WORK_MD_ROOT (로컬 단일 정본 — Google DriveFS)]
  ├─ _cases/*.md   (사안 마스터·키워드·사건번호 극성·후속조치·manualLinks·suppressedEdgeIds)
  └─ docs/**/*.md  (본문 + frontmatter dateStatus 단일 정본; curated는 본문 보호 전용)
        │  sync (프로젝터: event 삭제 + 3계층 + 2단계 억제 + Slot 1 SUPERSEDES)
        ▼
[data/local/decision.db (SQLite WAL + FTS5)] ◄── 읽기 전용 반부패 계층: _source/, union.db
   │  ▲ data/local/.decision-write.lock (NTFS 3프로세스 협력 락)
   │  ▲ data/local/cloud-push-state.json (마지막 푸시 포인터)
   ├──► [로컬 웹 127.0.0.1:8790]  mode:'local'  (전체 열람·브리프·날짜·숨김/복원·조치)
   ├──► [T3 stdio MCP]             기존 9종 + 신규 5종 = 14종 (발췌 기본 redactPii:true)
   └──► [decision:push]            단방향 POST HMAC-SHA256 (METHOD+PATH 바인딩)
                                    ① POST /api/sync/begin (schemaVersion:2 선검증)
                                    ② POST /api/sync/docs (변경 문서 선삭제) → /chunks (삽입)
                                    ③ POST /api/sync/nodes · /edges (sync_token 전량 업서트)
                                    ④ POST /api/sync/commit (sync_token 정리 + deletedDocIds)
                                           │
                                           ▼
                      [Cloudflare Pages + D1 (plu-decision.pages.dev)]
                       · mode:'cloud' (패스코드 세션, 완전 Read-Only)
                       · 열람·4모드 브리프·syncedAt 표시만 허용
                       · 모든 쓰기 및 로컬 관리 라우트 → 403 Forbidden
```

### 2. 데이터 모델 및 스키마 진화 (하위 호환 추가 마이그레이션)

#### 2.1 도메인 타입 확장 (`src/domain/decision-ontology.ts`, `src/domain/decision-labels.ts`)

*   **노출 계층 (`VisibilityTier`)**: `'core' | 'supporting' | 'archive'` (`node.props.visibilityTier`, `edge.props.visibilityTier`에 저장; 구 데이터 로드 시 기본값 `'core'`).
*   **신규 엣지 유형 (`KgEdgeKind`)**: `'SUPERSEDES'`, `'CONFLICTS_WITH'` 추가(기존 18종 유지) 및 `VALID_EDGE_KINDS` 세트 신설.
*   **출처 등급 (`EpistemicOrigin`)**: `'curated' | 'frontmatter' | 'structured_table' | 'header_meta' | 'portal_acl' | 'regex_mention'` (기존 6종 명시).
*   **근거 추적 (`DerivationTrace`)**: `{ ruleId: string; origin: EpistemicOrigin; matchedSignals: string[]; inputIds: string[]; edgeId?: string; overrideState: 'auto' | 'manual' | 'suppressed' | 'ambiguous' }`. 파생·자동 연결 엣지(`SUPERSEDES`, `CONFLICTS_WITH`, `REPLIES_TO`)의 `edge.props.derivationTrace`에 인라인 저장하고, `matchedSignals`는 `'key=value'` 문자열 규약(예: `'citesDocNum=물류노조-2026-12'`, `'score=4'`)을 따른다.
*   **억제 감사 엔트리 (`SuppressedEdgeAuditEntry`)**: `{ edgeId: string; caseId: string; srcId: string; predicate: string; dstId: string; reason: string; status: 'suppressed' | 'stale' }`. `kg_nodes`에 저장하지 않는다.
*   **날짜 확정 상태 (`DateStatus`)**: `'inferred' | 'confirmed' | 'confirmed_undated'`.
    *   `month_only` 규약: `issuedOn`은 `'YYYY-MM-01'`로 정규화하고 `datePrecision: 'month_only'`를 병기하며 UI·브리프에서는 `'YYYY년 MM월 (일자 미확인)'`으로 출력한다.
    *   `confirmed_undated` 규약: `issuedOn: null`, `datePrecision: 'undated'`, `dateStatus: 'confirmed_undated'`로 고정해 날짜 미확인 대기열에서 영구 제외한다.
    *   교차 불변식(`validateWorkDocFrontmatter` 및 모든 날짜 입력 경계 강제): `(dateStatus === 'confirmed_undated' ⇒ issuedOn === null && datePrecision === 'undated')`, `(datePrecision === 'month_only' ⇒ issuedOn이 '-01'로 종료)`, `(datePrecision === 'exact_day' ⇒ 유효 ISO 일자)`.
*   **날짜 후보 (`DateCandidate`)**: `{ date: string; precision: 'exact_day' | 'month_only'; source: 'body_heading' | 'body_table' | 'filename' | 'raw_mtime_ref_only'; snippet: string }` (`raw_mtime_ref_only`는 참고 표시 전용, 자동 확정 거부).
*   **후속조치 (`DecisionActionItem`)**: 선택 필드 `updatedAt?: string` 추가. 액션 노드 `props` 직렬화는 `buildActionNodeProps(action)` 단일 순수 함수로 통일해 `InMemoryDecisionWorkbenchStore`의 `props.status` 불일치를 제거한다.
*   **사안 설정 이관 (`CaseSeedSpec`, `DEFAULT_CASES`, `CaseDossierFrontmatter`)**:
    *   `keywords?: string[]`, `bindingCaseNumbers?: string[]`, `distinguishCaseNumbers?: string[]`, `defaultAgendaYear?: string`(노사협의회 연도 기본값, 기존 `'2027'` 하드코딩 대체) 필드를 추가한다.
    *   기존 5개 `_cases/*.md`에 신규 필드가 `undefined`로 비어 있으면 런타임에 `DEFAULT_CASES`에서 사안 ID 기준으로 필드별 폴백한다(명시적 빈 배열 `[]`은 폴백하지 않음).
    *   `distill` 실행 순서를 `① 기본 사안 시드 → ② mdVault.listCases() 선행 로드 → ③ planDistillationGroups(rawFiles, cases)`로 고정하고, 잔존 하드코딩 경로(`resolvePrimaryCaseId`, `resolveAxisAndSubdir`, `buildDocMetadata`, `parseCouncilMinutesTable`, `workbench-router.ts:88`)를 주입된 사안 목록 참조로 치환한다.
*   **한국어 라벨 공용 모듈 (`src/domain/decision-labels.ts`)**: `decision-ontology.ts` 비대화를 막기 위해 UI·브리프 공용 라벨 7종(`CASE_STATUS_LABELS`, `ACTION_STATUS_LABELS`, `CLOCK_KIND_LABELS`, `POLARITY_LABELS`, `VISIBILITY_TIER_LABELS`, `PREDICATE_LABELS`, `EXTRACT_METHOD_LABELS`)을 분리한다.

#### 2.2 SQLite / D1 마이그레이션 (`0001_decision_kg_v2.sql`, `0002_decision_cloud_v2.sql`)

1,118노드·1,848엣지 규모에서 조기 비정규화와 4어댑터 SQL 푸시다운을 피하고, 실제 필요한 동기화·통계 컬럼만 추가한다.

*   **로컬 SQLite 전용 (`drizzle/decision/0001_decision_kg_v2.sql`)**:
    *   `ALTER TABLE kg_sync_runs ADD COLUMN undated_docs_count INTEGER NOT NULL DEFAULT 0;`
    *   `ALTER TABLE kg_sync_runs ADD COLUMN archive_edges_count INTEGER NOT NULL DEFAULT 0;`
    *   `ALTER TABLE kg_sync_runs ADD COLUMN conflicts_count INTEGER NOT NULL DEFAULT 0;`
*   **클라우드 D1 전용 (`apps/decision/drizzle/0002_decision_cloud_v2.sql`)**:
    *   `ALTER TABLE kg_sync_runs ADD COLUMN undated_docs_count INTEGER NOT NULL DEFAULT 0;`
    *   `ALTER TABLE kg_sync_runs ADD COLUMN archive_edges_count INTEGER NOT NULL DEFAULT 0;`
    *   `ALTER TABLE kg_sync_runs ADD COLUMN conflicts_count INTEGER NOT NULL DEFAULT 0;`
    *   `ALTER TABLE kg_nodes ADD COLUMN sync_token TEXT NOT NULL DEFAULT '';`
    *   `ALTER TABLE kg_edges ADD COLUMN sync_token TEXT NOT NULL DEFAULT '';`
    *   `ALTER TABLE kg_docs ADD COLUMN content_sha256 TEXT NOT NULL DEFAULT '';`
    *   `INSERT OR REPLACE INTO cloud_meta (meta_key, meta_value) VALUES ('schema_version', '2');`

### 3. 복합 규칙 기반 3계층 분류 및 미사용 `event` 노드 제거

*   **미사용 `event` 노드 제거**: UI와 브리프에서 쓰이지 않던 `event` 노드 및 연결 엣지 생성([decision-projector.ts#L533-L559](../src/domain/decision-projector.ts#L533-L559))을 삭제한다. 시계열(`pastMilestones`)은 날짜 확정 `core` 문서와 공문 왕복 묶음으로 직접 조립한다.
*   **복합 규칙 3계층 (`origin === 'regex_mention'` 단독 필터 금지)**:

| 계층 | 기본 노출 | 노드·엣지 분류 규칙 |
| :--- | :--- | :--- |
| **`core` (`핵심 자료`)** | 기본 표시 | ① `case`, `action`, `agenda`, `claim`, 핵심 `actor`(`actor:unit:HQ`, `actor:employer:지원단`, `actor:principal:우정사업본부`, `actor:rep_union:교대노조`, `actor:commission:노동위원회`, `actor:court:법원`) ② `document`: `datePrecision === 'exact_day'`이고 `(사안 축 핵심 역할: ruling, mediation, brief, opponent_brief, official_sent, official_received, demand_agenda, strategy)` 또는 `(규범·협의-공통 축 핵심 역할: cba, side_agreement, wage_agreement, guideline, council_minutes, statement — ADDRESSES_CASE 연결 포함)` ③ `precedent`: `binding_ruling`(기속력 있는 확정 판정·조정조서)·`distinguishing`(구별 판례) 또는 사안 `caseNumbers` 일치 판례 ④ `norm`: `cba`/`union_bylaws`/`admin_guideline`, 현행(미대체) `norm:term` 처우, 핵심 역할 문서(날짜 정밀도 무관)가 `CITES_NORM`으로 인용한 규범 ⑤ `council_item`: 원청 협의 귀결(`refersToPrincipal`) 또는 `미시행 재상정` ⑥ 엣지: `BELONGS_TO_CASE`, `DEFINED_IN_DOC`, `SUPERSEDES`, `CONFLICTS_WITH`, `REPLIES_TO`, `REBUTS`, `AMENDS_NORM`, `ESTABLISHES_TERM`, `DERIVES_AGENDA`, `TRIGGERS_ACTION`, `REFERS_TO_PRINCIPAL`, 핵심 역할 문서(날짜 정밀도 무관) 발 `CITES_NORM`·`CITES_PRECEDENT`, 규범·협의 핵심 문서의 `ADDRESSES_CASE` |
| **`supporting` (`보조 근거`)** | 하단 통합 칩 및 마일스톤 하위 접힘 | `evidence`(호증), `exhibit` 문서, `op_minutes`, `finance_tx`, `LINKED_PORTAL_DOC` 포털 문서, `month_only` 핵심 역할 문서, `supporting`(참고 지원) 판례, `합의` 완료 `council_item`, 비핵심 `actor`, 위 노드 관련 `SUPPORTED_BY`/`CONTRADICTED_BY`/`SUBMITTED_AS_EXHIBIT`/`LINKED_PORTAL_DOC`/`FUNDED_BY_TX` 및 `supporting` 문서 발 `CITES_NORM`/`CITES_PRECEDENT` |
| **`archive` (`참고·단순 언급`)** | 기본 접힘 (하단 통합 칩) | `reference`·`poster` 문서, `stub_needs_summary`·`google_shortcut`, `사안` 축 타 사안 문서의 단순 교차 `ADDRESSES_CASE`, `SUPERSEDES`로 대체된 과거 `norm:term`, 일반 `council_item`(`현행유지`/`추후 검토·협의`/`기타`), `undated` 문서(타임라인 하단 전용 바에만 분리 표기), Core 미인용 일반 `norm`, 단순 키워드 `ADDRESSES_CASE`/`INVOLVES_ACTOR`(`regex_mention`) 엣지 |

*   **UI 영역 일관성**: 타임라인 하단 `날짜 미확인 문서 N건` 바는 `undated` 문서 전용으로 단일 표기하고, 사안 화면 최하단 칩(`호증 N · 과거협약 M · 키워드언급 K · 참고 J`)은 `supporting + archive` 통합 영역으로 명시한다.
*   **동적 승격**: 통합 검색(`/api/search`)과 규범·호증 클릭 시에는 전체 DB/FTS5를 대상으로 조회하며, `core` 결과를 먼저 보여주고 하단에 `참고·과거자료에서 일치 M건`을 `[참고·과거자료에서 승격]` 배지와 함께 노출한다.

### 4. 결정론적 시간성 파생(Slot 1), 단협 개정 정렬, 명시 충돌 및 2단계 억제

1. **Slot 1 — 처우 기준 `(termCategory, employmentGroup)` 자동 `SUPERSEDES`**:
   *   엄격한 숫자 연도(`/^20\d{2}$/`, `ExtractedTreatmentTerm.year`)가 확인되고 `datePrecision !== 'undated'`인 `norm:term` 처우 노드만 대상으로 삼는다(`'연도미상'` 비교 제외).
   *   규범 위계 점수 `NORM_TIER_RANK = { statute: 7, enforcement_decree: 6, admin_guideline: 5, cba: 4, wage_agreement: 3, side_agreement: 2, work_rule: 1, union_bylaws: 0 }`를 정의한다.
   *   정렬 키는 `(effectiveOn ?? year + '-01-01', year, issuedOn ?? '', NORM_TIER_RANK[tier])` 내림차순이다. 동일 연월(`YYYY-MM`) 내 한쪽 이상이 `month_only`이거나 동일 정렬 키에 상충하는 `figures`/`excerpt`가 2건 이상 있으면 승자를 임의 선택하지 않고 양쪽 모두 `overrideState: 'ambiguous'`로 표기하며 `SUPERSEDES`를 발행하지 않는다.
   *   부분 개정(예: 2026 협약이 `식대`만 개정)은 해당 슬롯만 대체하며 미언급 항목(`가족수당` 등)의 현행 지위는 유지한다.
2. **단체협약 조문 개정 (`AMENDS_NORM` 날짜순 정렬)**:
   *   본협약과 별도합의서 문서 간 `SUPERSEDES`를 생성하지 않는다(일부 조문 개정 별도합의가 본협약 전체를 `archive`로 내리는 오류 방지). `lookupNorms()`에서 각 `norm:단체협약:제N조`에 연결된 `AMENDS_NORM` 별도합의 목록을 `(effectiveOn ?? issuedOn)` 날짜순으로 정렬해 표시한다.
3. **이행 공백 충돌 (`CONFLICTS_WITH`, `edge.props.gapKind = 'COMPLIANCE_GAP'`)**:
   *   `norm:term`에 `caseId`/`topicIds`가 없고 판정 `document`에 `polarity`가 없는 데이터 구조에서 정규식 자동 충돌 추론은 정규직 병가·임금 전체 오탐을 유발한다. 따라서 Phase 1에서는 `_cases/*.md`의 기존 `manualLinks`(`predicate: 'CONFLICTS_WITH'`, `note` 사유 기재)로 명시 선언하고, 사안 현재 기준 영역에 `확정 판정 ↔ 현행 처우`를 병렬 표기해 새 판정 유입 시 육안 대조 후 1줄 선언할 수 있게 한다.
4. **2단계 억제 파이프라인 및 `suppressedAudit`**:
   *   `extractGraphFromVaultDocs` 실행 순서: ① 기본 노드·엣지 추출(`danglingEdges` 발행 차단 및 드롭 목록 기록) → ② **1차 억제**: `_cases/*.md` `suppressedEdgeIds`로 기초 엣지 필터링 → ③ **Slot 1 파생 + 2차 억제**: 활성 기초 그래프에서 처우 `SUPERSEDES` 후보를 제안하고 `suppressedEdgeIds`에 포함된 파생 엣지를 제외한 뒤, **생존한** `SUPERSEDES`만으로 `supersededBy`를 확정(3연도 연쇄 `2026→2025→2024` 중 중간 `2026→2025`가 억제되면 `2026`과 `2025`를 모두 현행 `core`·`ambiguous`로 공존시키고 `2026→2024` 임의 재연결은 하지 않음) → ④ 최종 생존 그래프 기준으로 `visibilityTier` 및 `edge.props.derivationTrace` 부여, 1·2차 모두 미매칭 ID만 `staleSuppressedEdgeIds`로 보고.
   *   `suppressedAudit`은 `kg_nodes`에 메타 노드로 저장하지 않고 `GraphExtractionOutput.suppressedAudit` 반환 필드와 `WorkMdVault.listCases()`의 `suppressedEdgeIds` 직접 조회로 제공한다.

### 5. `.md` 단일 SSOT 비파괴 날짜 보완, 공문 체인 및 핵심 요지 발췌

1. **`.md` frontmatter 단일 SSOT 및 `rawSha256` 승계**:
   *   `reviewStatus: 'curated'`의 역할을 **본문 교정 보호 전용**(자동 본문 덮어쓰기 생략)으로 한정하고, 수동 확정 날짜는 각 `docs/**/*.md` frontmatter의 `dateStatus: 'confirmed' | 'confirmed_undated'` 한 곳에만 저장한다(별도 JSON 사이드카 미사용).
   *   `distillWorkToMdVault`는 시작 시 기존 볼트 `.md`를 스캔해 `docId` 인덱스 및 `rawArtifacts.filter(a => a.role === 'primary_text' || a.role === 'original')` 기준 `sha256` 인덱스를 구축한다. 재증류(`--force` 포함) 시 ① `docId` 일치, ② 미일치 시 `rawSha256` 유일 일치(복수 후보 충돌 시 자동 승계 금지 + 경고) 순으로 확정 날짜 필드(`issuedOn`, `datePrecision`, `dateStatus`)를 승계한다.
   *   `LocalWorkMdVault.writeDoc()`은 `force: true`에서도 기존 `.md`를 선조회해 확정 날짜를 보존하고, `curated` 문서도 명시적 날짜 보정 API 호출 시에는 frontmatter 날짜 필드만 안전 갱신할 수 있도록 분리한다. 파일명 변경으로 `rawSha256` 승계가 일어난 뒤 남은 구 경로 `.md`는 `decision:audit`가 고아 후보로 보고한다.
   *   `setDocDates(entries, { sync })`는 배치 전체를 사전 검증(`all-or-nothing`, 3필드 교차 불변식 + 문서 존재 확인)하고 `decisionRepos` 또는 `mdVault.readDocById`로 `relPath`를 해석해 갱신한다.
2. **암묵적 날짜 재추정 제거 및 파생 노드 ID 확정**:
   *   `extractGraphFromVaultDocs` 내 `resolvedDate`([decision-projector.ts#L450-L453](../src/domain/decision-projector.ts#L450-L453))의 즉석 날짜 재파싱을 제거해 frontmatter와 DB 날짜가 일치하도록 강제한다.
   *   파생 노드 ID 정책: `event`는 삭제, `council_item`은 안정 문서 ID 기반(`council:${docSlug}:${rowIndex}`), `norm:term`은 `year` 기반 유지. 기존 `suppressedEdgeIds`/`manualLinks` 고아 발생 시 `decision:audit`가 경고한다.
3. **공문 회신 체인(`REPLIES_TO`), `detectActionAlerts` 오탐 제외 및 `keyTakeaway` 발췌**:
   *   `inferLetterReplyLinks`의 30일 상수 2곳(`src/domain/decision-extractors.ts` 기본 매칭·`2차/재요청` 연쇄 해소) 모두 최대 60일(30일 초과는 문서번호 또는 발신일 명시 인용 시 허용)로 확장하고, `month_only` 문서는 자동 매칭에서 제외하며 `matchedSignals`를 `edge.props.derivationTrace`에 기록한다.
   *   `detectActionAlerts`는 `month_only` 발신 공문을 `monthOnlyPendingLetters`(일자 확인 필요 보조 안내)로 분리하고, 종결 사안(`case.status === 'closed'`), `최초신고서`(역할/제목 패턴, `src/domain/decision-distill.ts:413` 분류 건), 후속 `ruling`/`mediation` 존재 건을 미회신 경보에서 제외한다.
   *   `ruling`, `mediation`, `official_sent`, `official_received` 본문에서 구조 앵커(`주문`, `조정조항`, `요구사항`, `회신 내용`, `답변`, `결론`) 직후 2~3줄을 `props.keyTakeaway`로 추출한다.

### 6. HTTP API · T3 MCP · 로컬 3프로세스 직렬화 · 단방향 D1 증분 동기화

#### 6.1 HTTP 라우트 권한 매트릭스 (`src/decision/workbench-router.ts`, `src/decision/server.ts`, `apps/decision/src/app-handler.ts`)

`HandleWorkbenchRequestOptions`에 `mode: 'local' | 'cloud'`를 필수로 주입하고 서버 라우터에서 권한을 강제한다.

| 엔드포인트 | Local (`127.0.0.1`) | Cloud (`Pages+D1`) | 비고 |
| :--- | :---: | :---: | :--- |
| `GET /api/overview`, `/api/cases/:id`, `/api/search`, `/api/graph`, `/api/norms`, `/api/council-terms`, `/api/doc` | 허용 | 허용 | `?tiers=core,supporting` 기본값, `archiveCounts` 반환, `decodeURIComponent` `try/catch` 400 가드, `GET /api/graph?tiers=...&maxNodes=24`, 로컬 전용 `hasUnpushedChanges`/`lastPushedAt` 노출(`/api/overview`, `/api/health`) |
| `POST /api/brief` | 허용 | 허용 | 4개 모드 차별화 + HTML `<table>`, 모드별 필수 계층 독립 로드 |
| `POST /api/actions/status` | 허용 | **`403`** | Phase 1 클라우드 Read-Only; 로컬에서는 `{ caseId, actionId, status }` 부분 패치(기존 메타데이터 보존, 비존재 ID `404`) |
| `POST /api/actions` | 허용 | **`403`** | 신규 조치 생성·전체 편집 |
| `POST /api/suppress-edge`, `POST /api/restore-edge`, `GET /api/suppressed-edges` | 허용 | **`403`** | 로컬 오탐 숨김·복원 및 `WorkMdVault.listCases()` 직접 조회 |
| `GET /api/undated-docs`, `POST /api/docs/date`, `POST /api/docs/dates` | 허용 | **`403`** | 단건·다건 배치 날짜 확정(`{ entries, sync?: boolean }`, `sync` 기본 `true`) |
| `POST /api/distill`, `POST /api/sync` | 허용 | **`403`** | 로컬 `server.ts` 전용(클라우드 모드 가드 `403` 확정) |

#### 6.2 로컬 3프로세스 직렬화 락 및 미반영 변경 영속 상태

*   웹 서버(`server.ts`), T3 stdio MCP(`mcp-server.ts`), CLI(`src/cli/index.ts`)는 모두 별도 OS 프로세스이므로, `DecisionService` 쓰기 경계에 **로컬 NTFS 경로 `data/local/.decision-write.lock`**(`wx` 원자 생성 + stale PID 검사·만료 회수 + 짧은 백오프)과 SQLite `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;`을 적용한다. Google DriveFS 위(`WORK_MD_ROOT`)에는 락 파일을 두지 않는다.
*   `decision:push` 성공 시 `data/local/cloud-push-state.json`에 `{ lastPushedAt, lastPushedSyncRunId }`를 저장하고, `latestSyncRun.syncedAt > lastPushedAt`로 `hasUnpushedChanges`를 계산해 로컬 웹·MCP·CLI 어디서 수정·푸시해도 동일하게 표시한다.

#### 6.3 단방향 D1 해시 증분 푸시 프로토콜

*   모든 동기화 경로를 `POST`로 통일(`POST /api/sync/begin`, `/api/sync/docs`, `/api/sync/chunks`, `/api/sync/nodes`, `/api/sync/edges`, `/api/sync/commit`)하고, `src/domain/sync-auth.ts`의 HMAC 서명 입력을 `${timestampMs}.${method}.${pathname}.${rawBody}`로 확장하며 `sha256Hex`를 단일 원천으로 재사용한다.
*   1. **핸드셰이크 (`POST /api/sync/begin`)**: `{ schemaVersion: 2, syncToken, redactedMode }` 전송. `cloud_meta.schema_version`을 `kg_docs.content_sha256` 조회보다 먼저 검사해 불일치 시 `409 Conflict`를 즉시 반환한다. 정상이면 `{ schemaVersion: 2, existingDocHashes, prevRedactedMode }`를 반환한다(이 시점에 `DELETE` 실행 금지).
*   2. **변경 문서·청크 교체 (`docs` 선행 → `chunks` 후행)**: `content_sha256`은 **비식별 완료 후 전송 직전 직렬화 페이로드** 기준 해시로 계산한다. `prevRedactedMode !== redactedMode`이면 전체 문서를, 아니면 해시 변경·신규 문서만 전송한다. `/api/sync/docs` 처리 시 변경 문서의 `doc_node_id`별 기존 `kg_chunks_fts`·`kg_chunks`를 문서당 1회 선삭제한 뒤 `/api/sync/chunks`가 삽입만 수행해 40청크 분할 시 자가 삭제와 FTS5 중복을 차단한다(단건 900KB 사전 검증 + 5xx 최대 2회 지수 백오프 재시도).
*   3. **노드·엣지 `sync_token` 전량 업서트**: `splitByCountAndBytes(..., 250 * 1024)`로 전량 업서트하며 모든 행에 이번 `syncToken`을 기록한다(`row_hash` 델타 미사용).
*   4. **커밋 정리 (`POST /api/sync/commit`)**: `{ syncToken, deletedDocIds, stats, opCommitteeQuorum, redactedMode }`를 받아 단일 `db.batch()`로 `DELETE FROM kg_nodes WHERE sync_token != ?`(파라미터 1개), `DELETE FROM kg_edges WHERE sync_token != ?`(파라미터 1개), `deletedDocIds` 80개 이하 청크 `IN (...)` 삭제(`kg_docs`/`kg_chunks`/`kg_chunks_fts`), `kg_sync_runs`·`cloud_meta`(`op_committee_quorum`, `redacted_mode`) 갱신을 수행한다. 성공 시 `data/local/cloud-push-state.json`을 갱신한다(`--dry-run`은 네트워크·파일 쓰기 없음).

#### 6.4 T3 MCP 확장 (`src/decision/mcp-server.ts`)

기존 9개 읽기 도구(`kg_timeline_actions`는 `datedMilestones`·`undatedDocs` 분리 + `recentDocuments` 하위 호환 유지, `kg_subgraph`/`kg_search` `tiers` 지원)에 **신규 5종 도구**를 추가한다(총 14종, 본문·발췌 기본 `redactPii: true` + `redactVaultDoc`/`redactKgNode` 공용 마스킹):

1. `kg_list_undated_docs`: `{ caseId?, docRole?, limit?, redactPii? }` — 후보 날짜(`dateCandidates[]`)와 비식별 미리보기 반환.
2. `kg_set_doc_date`: `{ entries: Array<{ docId, issuedOn, datePrecision, dateStatus }>, sync?: boolean }` — 배치 상한 50건, 3필드 교차 불변식 검증, 비존재 `docId` 거부, `raw_mtime_ref_only` 자동 확정 거부.
3. `kg_suppress_edge`: `{ caseId, edgeId }` — `origin === 'curated'` 엣지 억제 요청 시 명시 에러 반환.
4. `kg_restore_edge`: `{ caseId, edgeId }` — 억제 ID 제거 후 즉시 재계산.
5. `kg_audit_graph`: `{ runSync?: boolean }` — Stage 2 의미 감사 지표 조회(옵션 지정 시 `sync` 선행 실행).

### 7. Past → Now → Next UX, 4모드 브리프 차별화 및 `ui.ts` 3모듈 구조

*   **모바일 4탭 축소 및 전역 검색**: `1. 상황판` · `2. 사안` · `3. 현행기준` · `4. 브리프` 하단 바 4칸 구성. 통합 검색(`/api/search`) 진입점은 상단 고정 검색바로 배치한다. 보조 `연결망 보기`는 `extractSubgraph` 기본 `maxNodes: 80`을 유지하되 UI `/api/graph` 호출에서만 `24`를 전달하며, 점수식 `epistemicWeight(curated:5, frontmatter:4, structured_table:3, header_meta:2, portal_acl:2, regex_mention:1) + coreBonus(core:4, supporting:1, archive:0) + alertBonus(3)`로 선별하고 `[핵심·보조만 / 참고 포함]` 토글을 제공한다.
*   **사안 상황실**: 상단 1화면 3줄 요약 카드 + `지금까지 / 현재 기준 / 할 일` 점프 앵커 → ① **지금까지 한 일**(확정 시계열 + 공문 왕복 + `month_only` 배지 + 접힌 `날짜 미확인 문서` 바) → ② **현재 기준**(보유 신호 병렬 조합: 주장·반박 대조표 / `이행 공백 충돌` 병렬 비교 / 교섭 요구안 × 현행 처우 / 공문 요지 `keyTakeaway` × 노사협의회, 보유 신호 0건 시 핵심 문서 요약 폴백; 자동 항목에 `[자동 추출]` 근거 펼침 및 로컬 1클릭 숨기기) → ③ **앞으로 할 일**(로컬 후속조치 상태 변경·유도 할 일; 클라우드는 읽기 전용 표시) → 하단 `supporting + archive` 통합 분해 건수 칩(`호증 N · 과거협약 M · 키워드언급 K · 참고 J`, 10건 단위 펼침).
*   **4개 브리프 모드 차별화 명세** (`renderMarkdownSafe` 공용 유틸로 HTML `<table><thead><tbody>` 인쇄):

| 모드 키 | 한국어 제목 | 목차 순서(우선순위) | 필수 `BriefInputData` 추가 필드 |
| :--- | :--- | :--- | :--- |
| `negotiation` | 교섭 대비 | 핵심 쟁점·요구안 → 현행 고용형태별 처우 → 근거 협약·개정 이력 → 주요 공문 경과·미회신 | `treatmentMatrix`, `letterChains`, `briefingView` |
| `letter` | 공문 작성 | 발신·회신 체인 및 미회신 경과 → 인용 근거 조항·판례 → 핵심 요구·답변 요지 → 후속 기한 | `letterChains`, `briefingView` |
| `hearing` | 심문회의 | 주장·반박 대조표(미보유 시 핵심 문서 요지) → 선행 판례·결정 → 제출 호증 목록 → 기일·후속조치 | `briefingView`, `complianceGaps` |
| `op_committee` | 운영위원회 상정 | 경과 3줄 요약 → 현재 기준·`이행 공백 충돌` → 의결 주문·정족수(`opCommitteeQuorum`)·재정 요약(`finance_tx`) → 향후 일정 | `complianceGaps`, `briefingView` |

*   **한국어 용어 표준화 & `ui.ts` 3모듈 축소**: [GLOSSARY.md](../src/decision/GLOSSARY.md)에 `curated` 역할 한정(`본문 교정 보호 전용`) 및 `OP_COMMITTEE`(내부 코드) vs `운영위원회`(UI·브리프 노출) 분리를 명문화한다. `src/domain/decision-labels.ts` 라벨 JSON을 `<script type="application/json" id="decisionLabels">` + `<`→`\u003c` 이스케이프로 주입해 기존 `new Function` 테스트와 호환한다. 클라우드 헤더에 `최종 동기화: YYYY-MM-DD HH:MM`, 로컬 웹에 `클라우드 미반영 변경 있음` 배지를 표시한다. 뷰 조립 로직은 타입드 `decision-engine.ts`로 옮기고 UI 파일은 `src/decision/ui.ts` + `src/decision/ui/{styles,client-script}.ts` 3개 응집 모듈로 유지한다(`authGate`/`btnLogout`/`@media (max-width: 760px)` 보존, `vm.Script` 구문 검증 게이트 추가).

### 8. 관측성 및 2단계 감사 게이트 (`decision:audit`)

`auditDecisionVaultAndGraph` / `DecisionService.runFullAudit()`는 `distill → audit → sync` 순서에서 `contentSource`·`unionRepos`를 주입받아 메모리 내 `extractGraphFromVaultDocs` 결과를 검증한다.

| 구분 | 지표 | 판정 규칙 |
| :--- | :--- | :--- |
| **치명 불변식 (non-zero 종료)** | `danglingEdges` | 미존재 `srcId`/`dstId` 참조 엣지 `0건` |
| **치명 불변식 (non-zero 종료)** | `frontmatterDateMismatches` | 볼트 frontmatter와 프로젝션 노드 날짜 불일치 `0건` |
| **치명 불변식 (non-zero 종료)** | `supersedesCycles` | `SUPERSEDES` DAG 순환 `0건` |
| **치명 불변식 (non-zero 종료)** | `treatmentScopeViolations` | 적용범위 제외 조항(`제8조 제외` 등) 오추출 및 비임금 별도합의(`근로시간면제` 등) 처우 혼입 `0건` |
| **경고 전용 (exit 0 + 요약)** | `undatedQueue`, `ambiguousSlots`, `complianceGaps`, `staleSuppressedEdgeIds`, `renamedOrphanMdFiles` | 확인 대기·동률·명시 충돌·고아 억제 ID·파일명 변경 후 잔존 구 `.md` 후보 보고 |

## Alternatives Considered

### Alternative 1: 수기 `_concepts/*.md` 10~15개 필수 작성 및 173건 인증 대기열 도입

*   **Pros**: 사람이 직접 작성·검수하므로 문장의 법리적 표현 정확도가 높다.
*   **Cons**: 현재 `curated` 문서가 `0/173건`인 상태에서 새 협약·판정 유입 시마다 수동 갱신이 밀리면 구버전 기준이 확정 진실처럼 남는 드리프트가 발생한다.
*   **Reason for Rejection**: 운영 제약으로 기각: 집행부의 수동 관리 여유가 적어 자동 분류·Slot 1 자동 대체와 예외적 보정을 기본으로 삼는다.

### Alternative 2: `origin === 'regex_mention'` 단일 기준으로 `core` vs `archive` 분리

*   **Pros**: 단일 조건으로 구현이 단순하고 프로젝터 규칙이 짧다.
*   **Cons**: 실제 코드베이스에서 `CITES_NORM`(404건), `CITES_PRECEDENT`(83건), 원청교섭 외 4개 사안의 노사협의회 연결 전부가 `origin: 'regex_mention'`으로 생성된다.
*   **Reason for Rejection**: 기술적 결함으로 기각: `CITES_NORM`(404건)·`CITES_PRECEDENT`(83건)가 일괄 누락되는 반면 `frontmatter.caseIds`가 부여된 참고·포스터 문서는 유지된다. 복합 구조 규칙 기반 3계층을 적용한다.

### Alternative 3: 날짜 수기 입력 시 문서 전체를 `reviewStatus: 'curated'`로 승격

*   **Pros**: 기존 `WorkDocFrontmatter` 스키마 수정 없이 수기 날짜를 보존할 수 있다.
*   **Cons**: 날짜 1개만 입력해도 원본 본문 재추출이 동결되고, `extractCbaAmendments` 조문 개정 추출이 꺼지며, 엣지가 `origin: 'curated'`로 승격돼 `suppressEdge`가 막힌다.
*   **Reason for Rejection**: 기술적 결함으로 기각: 본문 교정 보호(`curated`)와 필드 단위 날짜 확정(`dateStatus`)을 분리해야 한다.

### Alternative 4: 단협 문서 `SUPERSEDES` 및 `COMPLIANCE_GAP` 정규식 자동 추론까지 3슬롯 전면 자동화

*   **Pros**: 사안별 수기 선언 없이 새 판정·협약 유입 시 충돌 배지가 자동 갱신될 여지가 있다.
*   **Cons**: 일부 조문 개정 별도합의가 본협약 전체를 `archive`로 강등시킬 위험이 있고, `norm:term`에 `caseId`/`topicIds`가 없어 단시간 병가 판정이 정규직 병가·연차수당 판정이 임금 항목 전체에 충돌 오탐을 유발한다. 이를 막기 위한 수기 `complianceTargetSlots` 규칙과 조문 버전 노드는 복잡도 대비 실익이 낮다.
*   **Reason for Rejection**: 복잡도·오탐 위험으로 기각: 자동 대체는 Slot 1 처우 시계열로 한정하고, 단협 개정은 기존 `AMENDS_NORM` 날짜순 정렬·이행 공백 충돌은 `_cases/*.md` 명시 선언 및 병렬 표기로 수렴한다.

### Alternative 5: Phase 1에서 모바일 `POST /api/actions/status` 및 벽시계 LWW Pull-Before-Push 동시 도입

*   **Pros**: 회의 중 스마트폰에서 바로 후속조치 상태를 바꿀 수 있다.
*   **Cons**: 벽시계 LWW는 사람의 `_cases/*.md` 수기 편집(`updatedAt` 미갱신), 노트북-엣지 시계 오차, 결정적 `override_id` 덮어쓰기에 취약하며, 구 Worker 롤백 시 `'action_status'` 유실과 양방향 의존성 결합이 Phase 1 납기·안정성을 저해한다.
*   **Reason for Rejection**: 운영 리스크 및 범위 팽창으로 Phase 2 분리: Phase 1은 클라우드 Read-Only 단방향 전환으로 끝내고, 모바일 조치 상태 변경은 Phase 2에서 D1 `AUTOINCREMENT seq` 커서 기반으로 별도 도입한다.

### Alternative 6: 별도 JSON 사이드카 파일 + `.md` frontmatter 동시 쓰기 및 양방향 역정합화

*   **Pros**: 다건 배치 날짜 입력 시 단일 JSON 파일 1회 쓰기로 끝낼 여지가 있다.
*   **Cons**: 개별 `.md`에도 동시 쓰기와 역방향 정합화를 두면 동일 볼트 내 이중 정본 충돌과 DriveFS N-파일 I/O가 함께 남는다. 또한 `WorkDocFrontmatter`에 이미 `rawArtifacts[].sha256`이 기록되어 있어 파일명 변경 시 승계 불가 전제가 성립하지 않는다.
*   **Reason for Rejection**: 이중 정본 결함으로 기각: `.md` frontmatter(`dateStatus`) 단일 정본 + 기존 볼트 `rawArtifacts[].sha256` 스캔 승계로 1문서=1파일 구조([ADR-0010](./adr/0010-local-decision-knowledge-graph-workbench.md))를 유지한다.

### Alternative 7: D1 `sync_gen` 이중 적재 원자 스왑 및 노드·엣지 `row_hash` 델타 병행

*   **Pros**: 세대 포인터 전환으로 스냅샷을 격리하고 미변경 노드·엣지 쓰기를 생략한다.
*   **Cons**: `sync_gen`은 매 푸시마다 문서·청크·FTS5를 중복 삽입해 D1 무료 쓰기 한도(100,000 rows/day)를 빠르게 소진한다. 또한 `row_hash` 델타(업서트 생략)와 `sync_token` 정리를 병행하면 미변경 행이 커밋 시 전량 삭제된다.
*   **Reason for Rejection**: 인프라 제약 및 정리 충돌로 기각: 노드·엣지(~2,500행)는 `sync_token` 전량 업서트 2-쿼리 정리로, 문서·청크·FTS5만 post-redaction `content_sha256` 문서 단위 원자 교체로 처리한다.

## Risks & Mitigations

| 위험 | 발생 조건 | 영향 | 완화책 | 잔여 한계 |
| :--- | :--- | :--- | :--- | :--- |
| 푸시 중단 시 구/신 그래프 일시 혼재 | `/api/sync/nodes`·`/edges` 도중 네트워크 단절 | `commit` 전까지 일부 구·신 엣지가 D1에 공존 | 5xx 최대 2회 지수 백오프 재시도 + `decision:push` 재실행 시 `sync_token` 기반 멱등 정리 | 재시도 실패 후 재실행 전까지 일시적 혼재 가능 |
| 날짜 승계 단절 | 동일 회차에 원본 내용 수정 + 파일명 동시 변경 | `docId`·`rawArtifacts[].sha256` 모두 불일치 | `decision:audit`가 신규 미확정 문서 및 잔존 구 `.md` 후보를 경고 | 자동 재결합 불가(수동 1회 재확정 필요) |
| Windows + Google DriveFS 점유/충돌 | 웹·MCP·CLI 동시 쓰기 또는 다건 `.md` 일괄 갱신 | `EPERM`/`EBUSY`, 충돌 복제본 생성 | 락 파일을 DriveFS 외부 NTFS(`data/local/.decision-write.lock`)에 배치, SQLite WAL/`busy_timeout=5000`, 짧은 재시도 백오프 | 다건 날짜 입력 시 DriveFS 쓰기 지연 수 초 발생 가능 |
| Cloudflare 무료 티어 상한 | Workers 10ms CPU, D1 100-파라미터·100k 쓰기/일·500MB, `no-store` 번들 크기 | 쿼리 실패·응답 지연·쓰기 한도 초과 | `sync_token` 파라미터 1개 삭제, `deletedDocIds` 80개 청크, 문서 단위 원자 청크 교체, UI 3모듈 축소(gzip < 50KB 목표) | 대규모 최초 재적재 시 청크 분할 시간 소요 |
| PII 노출 표면 | 신규 발췌 필드 및 기존 `--redact` 미스크러빙 필드 | 비식별 모드에서 실명·연락처 잔존 가능 | 신규 필드(`keyTakeaway`, `dateCandidates[].snippet`, `derivationTrace.matchedSignals`, `sender`/`receiver`)는 공용 `redactVaultDoc`/`redactKgNode`로 마스킹 | 기존 `edges.evidenceQuote` 등 정책은 NG1에 따라 Phase 2 별도 정비 |
| 레거시 D1 행·롤백 버전 불일치 | 운영 D1 `cloud_overrides` 잔존, Pages 단독 롤백 | 구 오버라이드 유실, HMAC/`schemaVersion` 409/401 | 롤아웃 1단계 Q1 조회·이관, 롤백 시 Pages Worker와 CLI 커밋을 함께 이전 버전 고정 | Phase 1은 클라우드 Read-Only이므로 클라우드 발 데이터 유실 없음 |
| 기존 `_cases/*.md` 회귀 | 기존 5개 파일에 신규 설정 필드 미기재 | 사안 키워드·극성·재정 매칭 누락 | 미설정(`undefined`) 필드는 `DEFAULT_CASES`에서 사안 ID별 런타임 폴백(명시적 `[]` 구분) | 수기 편집 시 빈 배열과 미설정 차이를 문서화해야 함 |

## Non-Functional Requirements

*   **보안 및 개인정보 보호**:
    *   `union-portal` 공개 비식별 정책([privacy.ts](../src/domain/privacy.ts)) 및 기존 패스코드·기본 비식별 경계는 유지한다(NG1).
    *   클라우드 쓰기 차단은 UI 숨김에만 의존하지 않고 서버 라우터(`mode: 'cloud'` → `403 Forbidden`)에서 강제한다.
    *   신규 발췌 텍스트 필드(`keyTakeaway`, `dateCandidates[].snippet`, `derivationTrace.matchedSignals`, `sender`/`receiver`)는 `--redact` 푸시 및 MCP(`redactPii: true` 기본) 경로에서 공용 함수로 마스킹한다.
*   **성능 및 Cloudflare 무료 티어 쿼터**:
    *   죽은 `event` 노드·엣지 제거로 불필요한 DB 저장·동기화 행을 줄인다.
    *   `buildRebuttalMatrix`·`lookupNorms`는 `Map` 기반 O(E)로 교체하고, `/api/norms` 조문 펼침 시 클라이언트 캐시를 사용해 반복 재호출 `0건`을 유지한다.
    *   post-redaction `content_sha256` 비교로 문서 변경이 없는 2회차 `decision:push` 시 `docs`·`chunks`·`chunks_fts` 재쓰기 `0건`을 달성한다.
    *   로컬 `no-store` HTML 페이로드는 UI 3모듈 축소 후 gzip 기준 `< 50KB`를 목표로 하며, 3프로세스 쓰기는 `data/local/.decision-write.lock`과 SQLite WAL/`busy_timeout=5000`으로 직렬화한다.
*   **롤아웃 및 롤백 (하위 호환 추가 마이그레이션)**:
    1. 운영 D1 사전 점검(Q1): `npx wrangler d1 execute plu-decision-db --remote --command "SELECT override_id, override_kind, case_id, updated_at FROM cloud_overrides;"`로 `override_kind IN ('suppress_edge', 'action')` 레거시 행을 조회하고, 발견 시 로컬 `_cases/*.md`로 이관한 뒤 정리한다.
    2. `0002_decision_cloud_v2.sql` 선적용(모든 신규 컬럼 `DEFAULT`/`NULL` 허용 + `schema_version = '2'` 시드).
    3. Cloudflare Pages Functions 배포 → 로컬 `npm run decision:distill` → `npm run decision:audit` → `npm run decision:sync` → `npm run decision:push`.
    4. 롤백: `schemaVersion: 2` 및 `METHOD+PATH` HMAC 규격이 함께 바뀌므로 롤백 시 Pages Worker와 로컬 CLI를 동일 이전 커밋으로 함께 되돌린다. Phase 1 클라우드는 Read-Only이므로 롤백으로 인한 클라우드 발 데이터 유실은 없다.

## Additional Resources

*   [ADR-0001](./adr/0001-static-local-first-cloud-ready.md), [ADR-0004](./adr/0004-typescript-single-stack.md), [ADR-0005](./adr/0005-sqlite-source-of-truth-with-sync-adapters.md), [ADR-0008](./adr/0008-committee-deliberation-serverless-boundary.md), [ADR-0010](./adr/0010-local-decision-knowledge-graph-workbench.md)
*   [GLOSSARY.md](../src/decision/GLOSSARY.md) — 의사결정 컨텍스트 도메인 어휘 정본

## Future Improvements

*   **Phase 2 — 모바일 비공개 클라우드 후속조치 상태 변경**: D1 `INTEGER PRIMARY KEY AUTOINCREMENT seq` 커서 기반 추가 전용 이벤트, `DecisionService` Pull 오케스트레이션(`decision-cloud-push.ts` 단방향 포트 유지), `POST /api/actions/status` `WHERE node_id = ? AND kind = 'action'` `json_set`(`changes === 0 → 404`)·삭제 Tombstone 우선·`Origin`/`Content-Type: application/json` CSRF 가드, 모바일 5초 Undo(즉시 `POST` + 취소 시 이전 상태 보상 `POST`), 롤백 전 오버라이드 소진 절차.
*   **비공개 클라우드 전체 비식별 경계 별도 정비**: [decision-cloud-push.ts](../src/services/decision-cloud-push.ts)의 기존 `edges.evidenceQuote` 등 잔여 필드 스크러빙 보강 및 기본 비식별 전환 검토.
*   **4개 사안 수기 콘텐츠 및 스캔 문서 보강**: 수기 주장·반박 대조표 미보유 4개 사안과 21건 `stub_needs_summary` 요약 보완.
*   **운영위원별 개인 PIN 세션**: 직책 단위 변경자 기록이 필요해질 때 [ADR-0008](./adr/0008-committee-deliberation-serverless-boundary.md) 패턴 적용.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### A. 순수 도메인 계층 (`src/domain/`, 외부 I/O 0건)

##### 1. `src/domain/decision-ontology.ts` (Modify)

*   **Type / Scope**: Domain Types, Cross-Field Validators & Case Seed Extensions
*   **Proposed Changes**:
    *   `VisibilityTier` (`'core' | 'supporting' | 'archive'`), `DateStatus` (`'inferred' | 'confirmed' | 'confirmed_undated'`), `DateCandidate` (`'neighbor_doc'` 제외), `DerivationTrace`, `SuppressedEdgeAuditEntry` 타입 추가.
    *   `KgEdgeKind`에 `'SUPERSEDES'`, `'CONFLICTS_WITH'` 추가 및 `VALID_EDGE_KINDS` 세트 신설.
    *   `KgNode`/`KgEdge` `props` 내 `visibilityTier` 규칙 문서화(구 데이터 로드 시 기본 `'core'`).
    *   `WorkDocFrontmatter`에 `dateStatus?: DateStatus`, `dateCandidates?: DateCandidate[]` 추가.
    *   `DecisionActionItem`에 `updatedAt?: string` 추가 및 `buildActionNodeProps(action)` 단일 직렬화 함수 추가.
    *   `CaseSeedSpec`, `DEFAULT_CASES`, `CaseDossierFrontmatter`에 `keywords?: string[]`, `bindingCaseNumbers?: string[]`, `distinguishCaseNumbers?: string[]`, `defaultAgendaYear?: string` 초기값·타입 확장.
    *   `validateWorkDocFrontmatter()`에 `(issuedOn, datePrecision, dateStatus)` 3필드 교차 불변식 검증 추가, `validateCaseDossierFrontmatter()`에 `manualLinks[].predicate` 검증 추가.
*   **Rationale**: 타입 계약과 교차 불변식을 순수 도메인에 단일화한다.

##### 2. `src/domain/decision-labels.ts` (Create)

*   **Type / Scope**: Shared Canonical Korean Labels
*   **Proposed Changes**: UI·브리프 공용 한국어 라벨 맵 7종(`CASE_STATUS_LABELS`, `ACTION_STATUS_LABELS`, `CLOCK_KIND_LABELS`, `POLARITY_LABELS`, `VISIBILITY_TIER_LABELS`, `PREDICATE_LABELS`, `EXTRACT_METHOD_LABELS`)을 분리 정의한다.
*   **Rationale**: 654줄 `decision-ontology.ts`에 UI 표시용 문구가 섞이지 않게 분리하고 이중 라벨 정의를 없앤다.

##### 3. `src/domain/decision-extractors.ts` (Modify)

*   **Type / Scope**: Pure Text/Date/Term/Reply/Polarity Extractors
*   **Proposed Changes**:
    *   `extractDateWithCandidates(fileName, body, rawMtimeIso?)`: `undated`/`month_only` 문서에 대한 후보 날짜(`DateCandidate[]`) 산출(`raw_mtime_ref_only`는 참고 표시 전용).
    *   `extractEffectiveOnFromClause(text)`: 협약 문서 단위 메타 조항(예: `제9조(적용시기)` 예외 조항 제외) 시행일을 추출해 예외 제외 대상 `ExtractedTreatmentTerm`에 `effectiveOn: string | null`을 전파하고, `year`는 `/^20\d{2}$/` 검증을 통과한 연도만 인정한다.
    *   `extractCoreKeyTakeaway(docRole, body)`: `ruling`, `mediation`, `official_sent`, `official_received`의 구조 앵커 직후 2~3줄 발췌.
    *   `classifyPrecedentPolarity(caseNo, caseSpecs?)` 순수 함수 신설(`decision-projector.ts:619-623` 인라인 분류 이관).
    *   `inferCaseIdsFromText(sourceFolder, title, body, caseSpecs?)` 및 `resolvePrimaryCaseId(fm, caseSlugs?)`가 `CASE_FOLDER_NAMES`/`DEFAULT_CASES` 고정 상수 대신 주입된 사안 설정을 우선 참조하도록 변경(미설정 `undefined` 필드는 `DEFAULT_CASES` 사안 ID별 폴백).
    *   `inferLetterReplyLinks()`: 기본 매칭(`L1030`)과 `2차/재요청` 연쇄 해소(`L1069`) 두 곳 모두 최대 60일(30일 초과는 문서번호/발신일 명시 인용 시 허용)로 확장, `month_only` 자동 매칭 제외, `matchedSignals` 반환 추가.
*   **Rationale**: 정확한 심볼(`ExtractedTreatmentTerm`, `year`), 연말 체결·익년 시행 선후 판별, 2027/2028 사안 확장성, 회신 추론 근거 기록을 확보한다.

##### 4. `src/domain/decision-distill.ts` (Modify)

*   **Type / Scope**: Pure Distillation Planner & Vault Date Inheritance
*   **Proposed Changes**:
    *   `mergeVaultDocUpdate(existing, incoming, options)`: `reviewStatus: 'curated'` 역할을 본문 보호 전용으로 한정하고, `existing.frontmatter.dateStatus === 'confirmed' | 'confirmed_undated'`인 날짜 필드는 `reviewStatus === 'auto'` 및 `force: true`에서도 보존한다.
    *   `buildSha256DateIndex(existingDocs)` 및 `inheritConfirmedDate(record, idIndex, shaIndex)`: `rawArtifacts` 중 `role ∈ {'primary_text', 'original'}` 지문만 매칭(복수 후보 충돌 시 자동 승계 금지 + 경고)하고 승계 시 구 경로 `.md` 경고 목록을 반환한다.
    *   `resolveAxisAndSubdir(top, caseSlugs?)`, `buildDocMetadata(..., caseSpecs?)`, `planDistillationGroups(rawFiles, cases?)`, `buildDefaultCaseDossiers()`가 볼트에서 로드한 사안 설정을 사용하도록 갱신한다.
*   **Rationale**: 별도 JSON 사이드카 없이 `.md` 단일 정본에서 재증류와 단독 파일명 변경 날짜 승계를 달성하고 2026 사안 하드코딩을 제거한다.

##### 5. `src/domain/decision-projector.ts` (Modify)

*   **Type / Scope**: Pure Vault-to-KG Projector (3-Tier + Slot 1 `SUPERSEDES` + 2-Pass Suppression)
*   **Proposed Changes**:
    *   `extractGraphFromVaultDocs` 내 `resolvedDate`([decision-projector.ts#L450-L453](../src/domain/decision-projector.ts#L450-L453))의 즉석 날짜 재파싱 제거.
    *   미사용 `event` 노드 및 연결 엣지 생성([decision-projector.ts#L533-L559](../src/domain/decision-projector.ts#L533-L559)) 삭제.
    *   `DEFAULT_CASES`/`WON_CASES_RE`/`DISTINGUISH_CASES_RE`/`'2027'`/`parseCouncilMinutesTable` 내 `'case:원청교섭'`(L1017, L1050, L1056) 참조를 `params.cases`(미설정 `undefined` 필드별 `DEFAULT_CASES` 런타임 폴백) 및 `classifyPrecedentPolarity`로 치환.
    *   `council_item` 노드 ID를 안정 문서 ID 기반(`council:${docSlug}:${rowIndex}`)으로 고정(`norm:term`은 `year` 유지).
    *   추출·억제 파이프라인 4단계 분리:
        *   ① 기본 노드·엣지 추출(`keyTakeaway`, `dateStatus`, `dateCandidates`, `REPLIES_TO` `matchedSignals`, `buildActionNodeProps` 적용; `danglingEdges` 발행 차단 + 드롭 목록 감사 기록 — L507, L928, L1161–L1178, L1233 포함).
        *   ② **1차 억제**: `_cases/*.md` `suppressedEdgeIds`로 기초 엣지 필터링.
        *   ③ **Slot 1 파생 + 2차 억제**: 활성 기초 그래프에서 처우 `SUPERSEDES` 후보 제안(엄격 연도·`effectiveOn`·`NORM_TIER_RANK`, 동일 연월 `month_only` 또는 상충 시 `ambiguous`) → `suppressedEdgeIds` 파생 엣지 필터링 → 생존 `SUPERSEDES`만으로 `supersededBy` 확정(연쇄 중간 억제 시 양쪽 `core`·`ambiguous` 공존).
        *   ④ 최종 생존 그래프에 복합 규칙 `visibilityTier`(`규범`/`협의-공통` 핵심 문서 보존) 및 `edge.props.derivationTrace` 부여, 1·2차 미매칭 ID만 `staleSuppressedEdgeIds`로 보고.
    *   `GraphExtractionOutput`에 `suppressedAudit: SuppressedEdgeAuditEntry[]` 및 `auditSummary` 반환 필드 추가(`kg_nodes` 메타 노드 미생성).
*   **Rationale**: 파생 엣지 억제 가능화, `규범` 축 강등 버그 수정, 고아 엣지 차단, 죽은 `event` 정리, 메타 노드 오염 방지를 달성한다.

##### 6. `src/domain/decision-engine.ts` (Modify)

*   **Type / Scope**: Pure Reasoning Engine, Briefing View Builder, Redaction Helper & Brief Renderer
*   **Proposed Changes**:
    *   `buildCaseBriefingView(input)`: `summary3Lines`, `pastMilestones`(확정 `core` 문서 + 공문 왕복 + `month_only` 배지), `nowSectionBlocks`(보유 신호 병렬 조합: 대조표 / 명시 `이행 공백 충돌` / 요구안×현행처우 / `keyTakeaway`×노사협의회, 0건 시 핵심 요약 폴백), `nextItems`, `undatedDocs`, `archiveCounts`(`supporting + archive` 통합 분해) 산출.
    *   `buildRebuttalMatrix()`: O(E²) 중첩 루프를 `Map` 기반 O(E)로 교체.
    *   `extractSubgraph()`: `tiers?: VisibilityTier[]` 지원, 기본 `maxNodes: 80` 유지, `epistemicWeight + coreBonus + alertBonus` 우선순위 선별 추가.
    *   `detectActionAlerts()`: `DecisionAlerts.monthOnlyPendingLetters` 추가, `case.status === 'closed'`·`최초신고서`·후속 `ruling`/`mediation` 존재 건 제외, `props.actionStatus` 단일 키 읽기.
    *   `BriefInputData` 확장(`letterChains`, `treatmentMatrix`, `complianceGaps`, `briefingView`) 및 `renderDecisionBrief()`: 4개 모드 차별화 표 구현, `OP_COMMITTEE`→`운영위원회` 치환 및 원시 영문 enum 제거, `renderMarkdownSafe` 승격 공용 유틸로 HTML `<table><thead><tbody>` 생성.
    *   `redactVaultDoc()`·`redactKgNode()` 공용 순수 마스킹 함수 추가(신규 발췌 필드 및 `sender`/`receiver` 일괄 마스킹).
    *   `evaluateGraphSemanticAudit(nodes, edges, docs, cases)`: Stage 2 의미 감사 9개 지표(`danglingEdges`, `frontmatterDateMismatches`, `supersedesCycles`, `treatmentScopeViolations`, `undatedQueue`, `ambiguousSlots`, `complianceGaps`, `staleSuppressedEdgeIds`, `renamedOrphanMdFiles`) 산출.
*   **Rationale**: 뷰 조립을 타입드 도메인 계층에 집약하고, 4모드 브리프·HTML 표·PII 마스킹·의미 감사를 단일화한다.

##### 7. `src/domain/decision-markdown.ts` (Modify)

*   **Type / Scope**: Compatibility Barrel Re-export
*   **Proposed Changes**: `decision-ontology.ts`·`decision-labels.ts`·`decision-extractors.ts`·`decision-distill.ts`·`decision-projector.ts`의 신규 공개 타입·함수를 re-export한다.
*   **Rationale**: `test/decision-kg.test.ts` 등 기존 배럴 import 경로와의 호환성을 유지한다.

##### 8. `src/domain/sync-auth.ts` (Modify)

*   **Type / Scope**: Timestamped HMAC-SHA256 Sync Auth Helper
*   **Proposed Changes**: 서명·검증 입력을 `${timestampMs}.${method}.${pathname}.${rawBody}`로 확장하고, `sha256Hex()`를 Node/Cloudflare Workers 공용 단일 원천으로 유지한다.
*   **Rationale**: 동기화 요청의 메서드·경로 리플레이를 차단하고 해시 중복 구현을 제거한다.

#### B. 데이터베이스 마이그레이션 및 스토리지 계층

##### 9. `drizzle/decision/0001_decision_kg_v2.sql` (Create)

*   **Type / Scope**: Local SQLite Migration
*   **Proposed Changes**: `kg_sync_runs`에 `undated_docs_count`, `archive_edges_count`, `conflicts_count` 3개 컬럼(`INTEGER NOT NULL DEFAULT 0`)만 추가한다.
*   **Rationale**: 1,118노드 규모에서 불필요한 4컬럼 비정규화와 드리프트를 피하고 감사 통계만 영속화한다.

##### 10. `apps/decision/drizzle/0002_decision_cloud_v2.sql` (Create — gitignored private cloud)

*   **Type / Scope**: Cloudflare D1 Migration
*   **Proposed Changes**: `kg_sync_runs` 동일 3컬럼 + `kg_nodes.sync_token TEXT NOT NULL DEFAULT ''` + `kg_edges.sync_token TEXT NOT NULL DEFAULT ''` + `kg_docs.content_sha256 TEXT NOT NULL DEFAULT ''` + `INSERT OR REPLACE INTO cloud_meta (meta_key, meta_value) VALUES ('schema_version', '2');` 시드 SQL.
*   **Rationale**: 하위 호환 추가 마이그레이션, D1 100-파라미터 한도 무관 `sync_token` 정리, 해시 증분 푸시 기반을 마련한다.

##### 11. `src/storage/decision-sql.ts` (Modify)

*   **Type / Scope**: Runtime-Agnostic SQLite/D1 Row Mappers
*   **Proposed Changes**: `SCHEMA_VERSION = 2` 상수 추가, `rowToKgNode`/`rowToKgEdge`가 `props.visibilityTier`를 호환 읽기(미존재 시 `'core'`)하도록 유지, `kg_sync_runs` 3개 통계 컬럼 매핑 추가.
*   **Rationale**: 로컬·클라우드 공통 매핑 계약을 일치시킨다.

##### 12. `src/storage/decision-repositories.ts` (Modify)

*   **Type / Scope**: Abstract Storage Ports (Zero SQLite/FS Imports)
*   **Proposed Changes**:
    *   `WorkMdVault` 확장: `patchCaseActionStatus(caseId, actionId, status, updatedAt)`, `removeSuppressedEdge(caseId, edgeId)`, `updateDocFrontmatterByRelPath(relPath, updater)`.
    *   `KgSyncRunStats` 확장: `undatedDocsCount`, `archiveEdgesCount`, `conflictsCount` 추가(클라우드 `d1-store.ts`와 공유).
*   **Rationale**: [ADR-0001](./adr/0001-static-local-first-cloud-ready.md)/[ADR-0005](./adr/0005-sqlite-source-of-truth-with-sync-adapters.md) 경계를 유지한다.

##### 13. `src/storage/work-md-vault.ts` (Modify)

*   **Type / Scope**: Local Filesystem Vault Adapter
*   **Proposed Changes**:
    *   `writeDoc(record, { force })`: `force: true`에서도 기존 `.md`를 선조회해 확정 날짜를 보존하도록 수정.
    *   `patchCaseActionStatus()`: 기존 `ownerRole`, `baseDate`, `relatedDocId`, `title`, `dueDate`, `note`를 보존한 채 `status`와 `updatedAt`만 갱신.
    *   `removeSuppressedEdge()`: `_cases/*.md` `suppressedEdgeIds`에서 특정 엣지 제거.
    *   `updateDocFrontmatterByRelPath()`: `readDocById()` 전체 재귀 스캔을 피하고 `validateWorkDocFrontmatter()` 검증 후 날짜 필드만 원자 갱신(`curated` 본문 보존).
*   **Rationale**: `.md` 단일 SSOT의 보존성과 검증 경계를 보장한다.

##### 14. `src/storage/sqlite/decision-repositories.ts` (Modify)

*   **Type / Scope**: Local SQLite Repository Adapter
*   **Proposed Changes**: `replaceGraph()` 및 `getLatestSyncRun()`(L284–L301)에 신규 통계 3컬럼 저장·조회 반영, `PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;` 보장.
*   **Rationale**: 로컬 DB 통계 일관성 및 멀티 프로세스 읽기/쓰기 안정성을 확보한다.

#### C. 애플리케이션 서비스 계층 (`src/services/`, 포트 의존 전용)

##### 15. `src/services/decision-distill.ts` (Modify)

*   **Type / Scope**: Stage 1 Distillation & 2-Stage Audit Service
*   **Proposed Changes**:
    *   `distillWorkToMdVault()`: `① 기본 사안 시드 → ② mdVault.listCases() 로드 → ③ 기존 볼트 .md rawSha256 날짜 인덱스 구축 → ④ planDistillationGroups(rawFiles, cases) → ⑤ 날짜 승계·dateCandidates 산출 및 writeDoc` 순서로 실행.
    *   `auditDecisionVaultAndGraph()`(기존 `auditMdVault` 확장): Stage 1 Vault 감사 + `contentSource`/`unionRepos` 주입 기반 메모리 `extractGraphFromVaultDocs` 실행 결과에 대한 Stage 2 의미 감사를 통합 반환.
*   **Rationale**: `distill → audit → sync` 순서에서 최신 볼트 기준으로 의미 회귀를 검출한다.

##### 16. `src/services/decision-sync.ts` (Modify)

*   **Type / Scope**: Stage 2 KG Projection Sync Service
*   **Proposed Changes**: `extractGraphFromVaultDocs` 신규 통계 3필드(`undatedDocsCount`, `archiveEdgesCount`, `conflictsCount`)를 `replaceGraph`에 전달.
*   **Rationale**: 동기화 통계와 Stage 2 감사 지표를 일치시킨다.

##### 17. `src/services/decision-service.ts` (Modify)

*   **Type / Scope**: Local Decision Facade & Cross-Process Lock Coordinator
*   **Proposed Changes**:
    *   NTFS 협력 락 유틸(`data/local/.decision-write.lock`, `wx` 원자 생성 + stale PID 검사·만료 회수 + 짧은 백오프)을 모든 로컬 쓰기 진입점에 적용.
    *   `listUndatedDocs()`, `setDocDates(entries, { sync })`(`all-or-nothing` 검증, `decisionRepos`→`mdVault.readDocById` `relPath` 해석, 배치 1회 `sync`), `restoreSuppressedEdge(caseId, edgeId)`, `listSuppressedEdges()`(`WorkMdVault.listCases()` 직접 조회), `patchCaseActionStatus(caseId, actionId, status)`, `runFullAudit()`, `getCloudPushState()`(`data/local/cloud-push-state.json` 조회) 추가.
    *   `getCaseWorkspace(caseId, optionsOrTodayIso?)` 시그니처 하위 호환 유지.
*   **Rationale**: 로컬 웹·CLI·T3 MCP가 동일 비즈니스 규칙과 3프로세스 직렬화 락을 공유하도록 통합한다.

##### 18. `src/services/decision-cloud-push.ts` (Modify)

*   **Type / Scope**: One-Way Signed Incremental Cloud Push Adapter
*   **Proposed Changes**:
    *   `POST /api/sync/begin` `{ schemaVersion: 2, syncToken, redactedMode }` 호출(`409 Conflict` 즉시 중단), `existingDocHashes` 및 `prevRedactedMode` 수신.
    *   `sync-auth.ts`의 `sha256Hex`와 `${timestampMs}.${method}.${pathname}.${rawBody}` 서명 재사용.
    *   **비식별 완료 후 전송 직전 페이로드** 기준 `content_sha256` 계산(`prevRedactedMode !== redactedMode` 시 전체 문서 재전송); 변경 문서만 `/api/sync/docs` 선행 → `/api/sync/chunks` 후행 전송(단건 900KB 사전 검증 + 5xx 최대 2회 지수 백오프).
    *   `nodes`·`edges`는 `splitByCountAndBytes(..., 250 * 1024)`로 `syncToken` 포함 전량 업서트.
    *   `POST /api/sync/commit`에 `{ syncToken, deletedDocIds, stats, opCommitteeQuorum, redactedMode }` 전달(폴백 `stats` 리터럴 3필드 갱신 L124–L133), 성공 시 `data/local/cloud-push-state.json` 기록(`--dry-run` 무부작용).
*   **Rationale**: 단방향 경계를 유지하면서 FTS5 중복·100-파라미터 한도·`--redact` 해시 불일치를 해소한다.

#### D. 공유 워크벤치, 라우터, 로컬 서버, CLI, T3 MCP

##### 19. `src/decision/workbench.ts` (Modify)

*   **Type / Scope**: Runtime-Agnostic Workbench Facade (Zero `node:*` Imports)
*   **Proposed Changes**:
    *   `DecisionWorkbenchStore`에서 `upsertCaseAction?`·`suppressEdge?`·`patchCaseActionStatus?`·`restoreEdge?`·`listSuppressedEdges?`·`listUndatedDocs?`·`setDocDates?`를 optional 로컬 전용 포트로 선언.
    *   `getOverview()`: 사안별 3줄 요약, `{ coreCount, supportingCount, archiveCount }`, `undatedCount`, `conflictsCount`, 로컬 전용 `hasUnpushedChanges`/`lastPushedAt` 반환.
    *   `getCaseWorkspace(caseId, optionsOrTodayIso?: string | { tiers?: VisibilityTier[]; todayIso?: string })`: `buildCaseBriefingView()` 기반 3단 구조 + `archiveCounts` + 인라인 `derivationTrace` 반환(단일 사안 조회 시 타 사안 알림 제외).
    *   `lookupNorms()`: `Map` 기반 O(E) 조회 + `AMENDS_NORM` 날짜순 정렬.
    *   `searchKnowledge()`: `core` 우선 + `supporting`/`archive` 동적 승격 분리 반환.
    *   `generateBrief()`: 모드별 필수 계층을 독립 로드해 `BriefInputData` 확장 필드 전달.
    *   `InMemoryDecisionWorkbenchStore.upsertCaseAction`: `props.status` → `buildActionNodeProps()` 수정 및 신규 선택적 포트/필터 반영.
*   **Rationale**: 클라우드 Read-Only 전환과 메모리 스토어 버그 수정을 동시에 완결한다.

##### 20. `src/decision/workbench-router.ts` (Modify)

*   **Type / Scope**: Shared Fetch HTTP Router with Mode Capability Guard
*   **Proposed Changes**:
    *   `HandleWorkbenchRequestOptions`에 필수 `mode: 'local' | 'cloud'` 추가.
    *   `POST /api/actions/status`, `POST /api/actions`, `POST /api/suppress-edge`, `POST /api/restore-edge`, `GET /api/suppressed-edges`, `GET /api/undated-docs`, `POST /api/docs/date`, `POST /api/docs/dates`, `POST /api/distill`, `POST /api/sync` 모두 `mode === 'cloud'` 시 `403 Forbidden` 반환.
    *   `GET /api/cases/:id`의 `decodeURIComponent` `try/catch` 400 가드 및 `?tiers=`/`maxNodes` 파싱 추가.
    *   L88 `seed = 'case:원청교섭'` 하드코딩을 로드된 첫 활성 사안 ID로 치환.
*   **Rationale**: 서버 라우터에서 클라우드 Read-Only 경계와 동적 사안 확장을 강제한다.

##### 21. `src/decision/server.ts` (Modify)

*   **Type / Scope**: Local Loopback HTTP Server (`127.0.0.1:8790`)
*   **Proposed Changes**: `mode: 'local'` 주입, 모든 쓰기/동기화 요청을 `DecisionService` NTFS 락 경계로 위임, `/api/health`·`/api/overview`에 영속 `hasUnpushedChanges`/`lastPushedAt` 노출.
*   **Rationale**: 동일 프로세스뿐 아니라 MCP·CLI와의 동시 쓰기 경합을 방지하고 푸시 상태를 프로세스 간 일관되게 표시한다.

##### 22. `src/decision/mcp-server.ts` (Modify)

*   **Type / Scope**: Local stdio JSON-RPC 2.0 MCP Server
*   **Proposed Changes**:
    *   `DecisionMcpTarget`에 로컬 전용 쓰기·감사 메서드를 optional(`?`)로 선언(`DecisionWorkbench` 직접 주입 테스트 L1084 호환).
    *   기존 9종(`kg_timeline_actions` `datedMilestones`/`undatedDocs` 분리 + `recentDocuments` 유지, `kg_subgraph`/`kg_search` `tiers` 지원) + 신규 5종(`kg_list_undated_docs`, `kg_set_doc_date`, `kg_suppress_edge`, `kg_restore_edge`, `kg_audit_graph`[`runSync?: boolean`], 총 14종) 추가.
    *   배치 상한 50건, `origin === 'curated'` 엣지 억제 거부, `raw_mtime_ref_only` 자동 확정 거부, 기본 `redactPii: true` 적용.
*   **Rationale**: 로컬 T3 MCP 에이전트에서 안전 가드를 갖춘 날짜 보정·숨김/복원·감사를 지원한다.

##### 23. `src/cli/index.ts` (Modify)

*   **Type / Scope**: Union CLI Entrypoint
*   **Proposed Changes**: `decision audit-md` 출력에 Stage 2 9개 지표 반영 및 치명 불변식(`danglingEdges`, `frontmatterDateMismatches`, `supersedesCycles`, `treatmentScopeViolations`) 위반 시 non-zero 종료 코드 반환, `printHelp()`에 `decision push` 문서화.
*   **Rationale**: CLI와 자동 검증 루프에서 의미 회귀를 감지한다.

#### E. UI 모듈 계층 (Zero-CDN·무번들러 유지)

##### 24. `src/decision/ui.ts` (Modify) 및 `src/decision/ui/{styles,client-script}.ts` (Create 2 files)

*   **Type / Scope**: Modular Zero-CDN Workbench UI (3 Cohesive Modules)
*   **Proposed Changes**:
    *   `src/decision/ui.ts`: `renderDecisionWorkbenchHtml(options)` 유지, `decision-labels.ts` 라벨을 `<script type="application/json" id="decisionLabels">`(`<`→`\u003c` 이스케이프)로 1회 주입, `authGate`/`btnLogout`/`@media (max-width: 760px)` 유지.
    *   `src/decision/ui/styles.ts`: 기존 시각 스타일, 모바일 4탭 하단 바, 상단 고정 검색바, 1화면 요약 카드, 3단 점프 앵커, 충돌 병렬 카드, 날짜 확인 모달 스타일.
    *   `src/decision/ui/client-script.ts`: 공통 API 헬퍼, `/api/norms` 클라이언트 캐시(재호출 `0건`), `renderMarkdownSafe` 연동, 4탭(상황판·사안·현행기준·브리프), 하단 `[핵심·보조만 / 참고 포함]` 연결망 토글, 클라우드 헤더 `최종 동기화: YYYY-MM-DD HH:MM` + 편집 컨트롤 비노출, 로컬 `클라우드 미반영 변경 있음` 배지·날짜 확인 대기열·숨김 복원 이력.
*   **Rationale**: 6파일 과분할에 따른 전역 결합 위험을 줄이고 Zero-CDN·테스트 호환성을 유지한다.

#### F. 비공개 클라우드 앱 (`apps/decision/`, gitignored)

##### 25. `apps/decision/src/d1-store.ts`, `apps/decision/src/app-handler.ts`, `apps/decision/src/crypto.ts` (Modify)

*   **Type / Scope**: Cloudflare D1 Read-Only Store, Pages Handler & Crypto Consolidation
*   **Proposed Changes**:
    *   `d1-store.ts`: 중복 `CloudSyncStats` 제거 후 `KgSyncRunStats` 공유(`getLatestSyncRun()` 신규 3컬럼 읽기), `upsertCloudAction`/`suppressCloudEdge` 및 `cloud_overrides` 재생 로직 제거(Read-Only), `syncBegin`(`schema_version` 선검증 `409` + `existingDocHashes`/`prevRedactedMode`), `syncUpsertDocs`(변경 문서 `kg_chunks_fts`/`kg_chunks` 1회 선삭제)→`syncUpsertChunks`(삽입 전용), `syncUpsertNodes`/`syncUpsertEdges`(`sync_token`), `syncCommit`(`DELETE WHERE sync_token != ?` 2문장 + `deletedDocIds` 80개 청크 삭제 + `kg_sync_runs`/`cloud_meta`).
    *   `app-handler.ts`: `mode: 'cloud'` 주입, `DecisionWorkbenchStore` 로컬 쓰기 포트 미연결, `/api/sync/*` `POST` + `${timestampMs}.${method}.${pathname}.${rawBody}` HMAC 검증.
    *   `crypto.ts`: 중복 `sha256Hex` 제거 후 `src/domain/sync-auth.ts` 재사용.
*   **Rationale**: Phase 1 클라우드 Read-Only 경계와 D1 무료 티어 제약 준수를 완결한다.

#### G. 테스트 및 문서

##### 26. `test/decision-kg.test.ts`, `test/architecture-and-services.test.ts`, `apps/decision/test/cloud-app.test.ts`, `src/decision/GLOSSARY.md`, `docs/adr/0010-local-decision-knowledge-graph-workbench.md` (Modify)

*   **Type / Scope**: Tests, Domain Glossary & ADR
*   **Proposed Changes**:
    *   `test/architecture-and-services.test.ts`: `fakeVault`(`WorkMdVault` 신규 메서드 3종) 및 `fakeDecisionRepos`(`KgSyncRunStats` 3필드) 갱신.
    *   `test/decision-kg.test.ts`:
        *   기존 계약 갱신: `getCaseWorkspace`, `DECISION_MCP_TOOLS.length === 14`, `OP_COMMITTEE`→`운영위원회` 단언 2곳(L355, L1080), `handleDecisionWorkbenchRequest` 필수 `mode` 7곳(L1031–L1106), `calledEndpoints`(`POST /api/sync/*`, L726), `KgNode`/`KgEdge`/`KgSyncRunStats` 리터럴, `mergeVaultDocUpdate` 반환형.
        *   신규 테스트: 경계·회귀 시나리오 통합 코퍼스(`가족수당 제8조 제외`, `근로시간면제` 0건, `2025.12.31 체결/2026.01.01 시행`, `month_only` 동일 월 `ambiguous`, `undated`/`confirmed_undated`, `regex_mention` 법령·판례 `core` 보존), 죽은 `event` 미생성, 2단계 억제·연쇄 중간 억제·복원, 시나리오 A/B 날짜 승계 및 동시 변경 경고, 4모드 브리프 차별화 + HTML `<table>`, `InMemoryDecisionWorkbenchStore` `props.actionStatus`, `vm.Script` UI 스크립트 구문 검증, T3 MCP 신규 5종(`redactPii: true`), 2027 사안 확장 + 기존 `_cases/*.md` 폴백.
    *   `apps/decision/test/cloud-app.test.ts`: `0001_decision_cloud.sql` + `0002_decision_cloud_v2.sql` 순차 마이그레이션 적용(`0001` 단독 `409` 분리), `OP_COMMITTEE`→`운영위원회` 단언(L334), 클라우드 모든 쓰기 API(`POST /api/actions`, `/api/actions/status`, `/api/suppress-edge`, `/api/restore-edge`, `/api/docs/date*`) `403 Forbidden`, `METHOD+PATH` HMAC 검증, `sync_token` 정리·문서 단위 FTS5 비중복·미변경 문서 재전송 `0건`, `--redact` 변경 시 전체 재전송 검증.
    *   `src/decision/GLOSSARY.md`: `curated`(본문 교정 보호 전용), `OP_COMMITTEE`(내부 코드) vs `운영위원회`(UI·브리프 노출), 3계층 노출(`핵심 자료`/`보조 근거`/`참고·단순 언급`), `SUPERSEDES`(`개정·대체됨`), `이행 공백 충돌`, `derivationTrace`(`자동 추출 근거`), `confirmed_undated`(`상시·날짜없음 확정`) 추가.
    *   `docs/adr/0010-local-decision-knowledge-graph-workbench.md`: Phase 1 Read-Only 클라우드, `.md` 단일 SSOT + `rawSha256` 승계, `event` 삭제, 3계층, `sync_token` 단방향 증분 D1 동기화 반영.
*   **Rationale**: 기존 테스트 계약 파손을 예방하고 코드·어휘·ADR 정합성을 맞춘다.

### Implementation Sequence (수직 슬라이스별 독립 빌드·테스트 체크포인트)

1. **Slice 1 — 도메인·라벨·추출·증류·프로젝션·배럴 + 도메인 단위 테스트**: `decision-ontology.ts`, `decision-labels.ts`, `decision-extractors.ts`, `decision-distill.ts`, `decision-projector.ts`, `decision-engine.ts`, `decision-markdown.ts`, `sync-auth.ts` + `test/decision-kg.test.ts` 도메인 범위. 체크포인트: `npm run typecheck` && `npm test`.
2. **Slice 2 — 로컬 SQLite 마이그레이션·스토리지·NTFS 락·서비스 + 아키텍처 테스트**: `0001_decision_kg_v2.sql`, `decision-sql.ts`, `decision-repositories.ts`, `work-md-vault.ts`, `sqlite/decision-repositories.ts`, `services/decision-{distill,sync,service}.ts` + `test/architecture-and-services.test.ts`. 체크포인트: `npm run typecheck` && `npm test`.
3. **Slice 3 — 워크벤치·라우터·로컬 서버·MCP·CLI + 라우터/MCP 테스트**: `workbench.ts`, `workbench-router.ts`, `server.ts`, `mcp-server.ts`, `cli/index.ts` + `test/decision-kg.test.ts` 라우터/MCP 범위. 체크포인트: `npm run typecheck` && `npm test`.
4. **Slice 4 — 비공개 클라우드 Read-Only 전환 및 단방향 증분 동기화**: `0002_decision_cloud_v2.sql`, `d1-store.ts`, `app-handler.ts`, `crypto.ts`, `decision-cloud-push.ts` + `apps/decision/test/cloud-app.test.ts`. 체크포인트: `npm --prefix apps/decision run typecheck` && `npm --prefix apps/decision test` && `npm --prefix apps/decision run cf:build-check`.
5. **Slice 5 — UI 3모듈 개편·문서·실데이터 검증·운영 배포**: `ui.ts`, `ui/{styles,client-script}.ts`, `GLOSSARY.md`, `ADR-0010` + `vm.Script` UI 검증 + 운영 D1 사전 점검(Q1) → `0002` 마이그레이션 → Pages 배포 → `distill → audit → sync → push`. 체크포인트: `npm run check:local`.

### Verification Plan

*   **Typecheck & Build**:
    *   `npm run typecheck` (`0 errors`)
    *   `npm --prefix apps/decision run typecheck` && `npm --prefix apps/decision run cf:build-check` (Node 전용 import `0건`)
*   **Unit & Integration Tests**:
    *   `npm test` (전수 통과 — 경계·회귀 시나리오 통합 코퍼스, 2단계 억제·복원, 시나리오 A/B 승계, `vm.Script`, MCP 14종, 2027 사안 확장 + 폴백)
    *   `npm --prefix apps/decision test` (전수 통과 — Read-Only `403`, `0001`/`0002` `409`, `METHOD+PATH` HMAC, `sync_token` 정리, FTS5 비중복)
*   **Real Vault & Stage 2 Graph Semantic Audit**:
    *   `npm run decision:distill` → `npm run decision:audit` (`danglingEdges=0`, `frontmatterDateMismatches=0`, `supersedesCycles=0`, `treatmentScopeViolations=0`, `Core` 법령·판례 유지 확인) → `npm run decision:sync`
*   **Pre-Rollout & Cloud Incremental Sync Verification**:
    *   운영 D1 사전 점검(Q1): `npx wrangler d1 execute plu-decision-db --remote --command "SELECT override_id, override_kind, case_id, updated_at FROM cloud_overrides;"` 조회 및 발견 시 로컬 `_cases/*.md` 이관·정리
    *   `npm --prefix apps/decision run cf:migrate:remote` → `npm --prefix apps/decision run cf:deploy` → `npm run decision:push` (1회차 동기화 후 변경 없이 2회차 실행 시 `docs`/`chunks`/`chunks_fts` 재쓰기 `0건` 확인) → `GET https://plu-decision.pages.dev/api/health`
*   **Portal Regression & Privacy Gate**:
    *   `npm run check:local` (`typecheck` + `test` + `audit:privacy` `0 findings` + `build:site` + `validate:site` `0 errors`)

--------------------------------------------------------------------------------

<!-- Provenance: Drafted and reconciled through EGM brainstorm, draft, review, and resolve. -->

*Drafted with EGM*
