# 운영위원회 공문·성명서 초안 협업 및 다수결 의결 시스템 설계 명세서

> **문서 상태**: 확정 (`2026-12-20`) · 관련 결정: [ADR-0008](./adr/0008-committee-deliberation-serverless-boundary.md) · 연계 문서: [MVP 구현 계획](./COMMITTEE-DELIBERATION-MVP-PLAN.md)
>
> **목적**: 카카오톡 단톡방 중심으로 소통하는 우체국물류지원단 물류노동조합 운영위원회가 공문·성명서·자유 안건 초안을 스마트폰(카톡 인앱 브라우저)에서 함께 수정하고 다수결로 최종 승인한 뒤, 정식 문서로 조판·출력·반입하기 위한 아키텍처·보안·데이터·UI/UX 공식 설계 명세서입니다.

---

## 1. 문서 목적 및 9대 핵심 설계 결정 요약

| 번호 | 설계 영역 | 확정 결정 |
| :---: | :--- | :--- |
| **1** | **시스템 경계** | 공개 GitHub 저장소 기반의 `union-portal`(GitHub Pages)과 분리된 **별도 비공개 서버리스 웹앱(Cloudflare 무료 티어)**으로 운영하고, 가결된 성명서·회의록 요약만 `union-portal`로 내보내 연동 |
| **2** | **접근 · 인증** | **이중 진입**: 단톡방 비밀 공유 링크(`/d/:shareToken`)는 **무인증 즉시 열람**, 수정·댓글·투표 및 통합 안건함(`/inbox`) 진입 시에만 **운영위원 직책 선택 + 개인 4~6자리 PIN 확인**(기기 세션 쿠키 유지) |
| **3** | **협업 편집** | ① **문단별 직접 수정** ② **문단별·전체 댓글 달기** ③ **문서 전면 수정** 3가지 모두 지원 (수정마다 `v1 → v2` 리비전 생성 및 변경 비교 Diff 제공) |
| **4** | **단계 분리 & 승인 전/후 이원화** | **`검토·수정 중` ↔ `표결 진행 중(본문 잠금)`** 분리(단순 안건은 **`즉시 표결`** 선택 가능). **최종 승인(`approved`) 전에는 순수 반응형 HTML 웹페이지로만 열람·수정**하고, **최종 승인 후에만 정식 문서 조판 미리보기·직인 합성·인쇄/PDF 출력을 해금** |
| **5** | **의결 정족수** | **재적 운영위원 과반수 찬성**(`찬성 ≥ ⌊재적/2⌋ + 1`) + 미투표 위원 참여 보장을 위해 **전원 투표 완료·마감시한 도래·마감 확정** 시 최종 가결([bylaws.md](../_source/union/bylaws.md) 제26조 일반결의 정합) |
| **6** | **표결 공개 수준** | 안건별 3종 선택 (**기본값: `비공개 무기명`** / `종료 후 기명 공개` / `실시간 기명 공개`), 마감 전 본인 표 변경 허용, 참여 기록과 투표지 물리 분리 저장 |
| **7** | **권한 구조** | **운영위원 전원 동등 권한**(기안·수정·표결 개시·잠금 해제·마감 확정·운영위 설정 모두 가능, 전 과정 `audit_events` 감사 로그 기록) |
| **8** | **양식 · 산출물** | **공문**(A4 직인 포함 PDF + `물류노조 제YYYY-NN호` 자동 채번), **성명서**(`union-portal`용 `*.body.html` + `catalog.json` 메타데이터 조각), **자유 서식 안건**(결의·공고문 A4 조판), **회의록(`mom`) 반영용 의결·수정이력 요약서(`.md`/PDF)**, **실제 첨부파일(`붙임`) 업로드·미리보기** |
| **9** | **카톡 · UI/UX** | **무비용·전화번호 무수집**: 단톡방 공유 카드(Web Share) + 상황별 안내문구 1탭 복사, [DESIGN.md](../DESIGN.md) **"Broadsheet & Ledger"**(미색 장부 지면 + 심야 네이비 다크모드, 인쇄 시트 `#FFFFFF` 고정) 계승 |

---

## 2. 시스템 아키텍처 및 보안 경계

### 2.1 전체 아키텍처 다이어그램 (유지비 0원 서버리스 구성)

기존 `union-portal`과 동일한 TypeScript + Drizzle ORM + SQLite 단일 스택([ADR-0004](./adr/0004-typescript-single-stack.md), [ADR-0005](./adr/0005-sqlite-source-of-truth-with-sync-adapters.md))을 유지해 운영·유지보수 학습 비용을 최소화합니다.

```mermaid
flowchart TB
    subgraph KAKAO["카카오톡 운영위 단톡방 (스마트폰)"]
        CHAT["공유 카드 / 상황별 안내문구"]
        INAPP["카톡 인앱 브라우저 (모바일 웹)"]
        CHAT -->|"링크 탭 즉시 열람"| INAPP
    end

    subgraph CLOUD["비공개 운영위 협업·결재 웹앱 (Cloudflare Serverless 무료 티어)"]
        EDGE["Pages Functions API & 이중 렌더러\n• 비밀 토큰 검증 / PIN 세션 쿠키 / Rate Limit\n• 상태 머신 · 정족수 판정 · Pre-Vote 검증\n• DiscussionHtmlRenderer (승인 전) / FormalDocumentRenderer (approved 전용)"]
        D1[("Cloudflare D1 (Serverless SQLite)\n• 운영위원 직책·PIN 해시 · 안건 · 리비전 · 댓글\n• 분리형 투표함 · 공문 채번 대장 · 감사 로그")]
        R2[("Cloudflare R2 (비공개 버킷)\n• 붙임 첨부파일 (PDF·이미지·문서)\n• 위원장 직인 원본 (approved 전용 합성)")]
        EDGE --> D1
        EDGE --> R2
    end

    subgraph PORTAL["기존 union-portal (로컬 CLI + 공개 GitHub Pages)"]
        STMT["_source/statement/*.body.html\n+ catalog.json 메타데이터 조각"]
        MOM["_source/mom/YYYYMM 운영위원회 회의록.md\n서면결의 요약 마크다운"]
    end

    INAPP <-->|"열람(비밀링크) / 편집·투표·안건함(PIN 세션)"| EDGE
    EDGE -->|"가결 후 성명서 패키지 다운로드"| STMT
    EDGE -->|"가결 후 의결 요약서(.md) 다운로드"| MOM
```

### 2.2 내부 계층 분리 (`ADR-0001` 경계 준수)

| 계층 | 경로 | 책임 | 의존 금지 대상 |
| :--- | :--- | :--- | :--- |
| **도메인 계층** | `src/domain/` | 순수 업무 규칙(정족수·마감 평가, 어절/블록 Diff, 공문 번호 채번, 표결 전 필수 항목 검증, 성명서 AST 브리지, 타입 정의) | 파일시스템, DB 드라이버, R2, HTTP, 상위 계층 |
| **저장소 포트** | `src/storage/` | `DeliberationRepositories`, `AttachmentBlobStorage` 추상 인터페이스 및 D1/SQLite·R2/로컬 구현체 | 표현 계층, HTTP 프레임워크 |
| **서비스 계층** | `src/services/` | 안건 생성, 블록·전면 수정(낙관적 잠금), 댓글, 표결 개시·잠금 해제·마감 확정, `approved` 전용 내보내기 유스케이스 | D1/R2 드라이버 직접 결합(추상 포트만 경유) |
| **렌더러·웹 계층** | `src/renderers/`, `functions/api/`, `public/` | `DiscussionHtmlRenderer`(승인 전 반응형 웹), `FormalDocumentRenderer`(승인 후 정식 조판), API 라우팅·인증 미들웨어, 모바일 UI | 순수 도메인 규칙 중복 구현 |

### 2.3 Zero-Contact-PII 원칙

* **클라우드 DB 무저장 항목**: 조합원·운영위원의 **전화번호, 생년월일, 개인 이메일, 자택 주소**는 D1과 R2에 단 1바이트도 저장하지 않습니다([AGENTS.md](../AGENTS.md) 불변식 1·2 준수).
* **저장 허용 항목**: 공식 직책명(`위원장`, `사무국장`, `안양지부장`, `부평지부장`, `정책기획국장` 등), 선택적 공적 표시명, 단방향 해시된 PIN(`salt + PBKDF2-SHA256`), 조직단위 코드(`본조`/`안양지부`/`부평지부` 등)만 보관합니다.
* **도메인 어휘 준수**: 조합 조직은 `본조`(약칭 `본부`), `안양지부`(`안물`), `부평지부`(`부평물`)로 표기하고, 사측 근무 현장은 `안양사업소` 등 `사업장(사업소)`으로 구분합니다([GLOSSARY-MAP.md](../GLOSSARY-MAP.md)).

---

## 3. 5대 핵심 보안·무결성 메커니즘

### 3.1 이중 진입 인증 및 비밀 링크 보호

1. **비밀 공유 링크(`/d/:shareToken`) 무인증 열람**
   * 추측 불가능한 **144-bit 난수 토큰**(base64url 24자, `crypto.getRandomValues`)을 안건마다 발급합니다.
   * 링크 유출이 의심될 때 PIN 인증된 운영위원 누구나 **`[공유 링크 재발급]`**을 실행해 기존 토큰을 즉시 폐기하고 새 토큰을 발급할 수 있습니다(`audit_events` 기록).
2. **외부 크롤링·미리보기 캐시 차단**
   * 모든 HTML/API 응답에 `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` 헤더를 강제합니다.
   * 카카오톡 링크 카드 메타 태그(`og:title`, `og:description`)에는 **`[운영위 안건 · 표결중] 안건 제목`**과 상태 요약만 노출해 **본문 민감 내용이 외부 메신저 스크래퍼 캐시에 저장되지 않도록** 차단합니다.
3. **PIN 기반 기기 세션 쿠키 및 시도 횟수 제한**
   * 수정·댓글·첨부·표결 제어·투표 및 `/inbox` 통합 안건함 진입 시 **직책 선택 + 4~6자리 개인 PIN**을 확인합니다.
   * 검증 통과 시 서버 비밀키로 서명한 `HttpOnly; Secure; SameSite=Lax` 세션 쿠키(기본 유효 14일, 로그아웃·직책 전환 지원)를 발급해 같은 스마트폰에서 매번 PIN을 다시 입력하는 불편을 제거합니다.
   * 무차별 대입 방지를 위해 위원 ID + 요청 IP 기준 **연속 5회 실패 시 5분 일시 잠금**(또는 지수 백오프)을 적용하고 실패 이력을 감사 로그에 남깁니다.

### 3.2 안건별 3종 표결 공개 모드 및 무기명 분리 저장

참여 명단 확인(중복 방지·독려)과 비밀투표 원칙을 동시에 충족하기 위해 **참여 기록(`vote_participations`)**과 **투표지(`vote_ballots`)**를 물리적으로 분리합니다.

| 공개 모드 (`visibility_mode`) | 기본값 | 투표 중 표시 정보 | 마감 후 표시 정보 | `vote_ballots.member_id` 저장 |
| :--- | :---: | :--- | :--- | :--- |
| **`anonymous` (비공개 무기명)** | **기본** | 참여/미투표 명단 + 집계 수만 표시 (익명 사유 별도 목록) | 참여/미투표 명단 + 집계 수만 표시 (**영구 무기명**) | **`NULL`** (`ballot_hmac`만 저장) |
| **`reveal_after_close` (종료 후 기명 공개)** | - | 참여/미투표 명단 + 집계 수만 표시 (개인별 선택 마스킹) | 위원별 `찬성`/`반대`/`기권` 및 사유 공개 | 저장 (API가 종료 전 마스킹) |
| **`live_named` (실시간 기명 공개)** | - | 위원별 `찬성`/`반대`/`기권` 및 사유 즉시 공개 | 위원별 `찬성`/`반대`/`기권` 및 사유 공개 | 저장 (API가 즉시 반환) |

* **무기명 표 변경 메커니즘**: `anonymous` 모드에서는 `ballot_hmac = HMAC-SHA256(BALLOT_SECRET, "${agenda_id}:${round_no}:${member_id}")` 값을 키로 upsert합니다. 마감 전 본인이 PIN 세션으로 재투표하면 기존 익명 투표지가 교체되고, DB 원본을 열람해도 `member_id`가 `NULL`이며 `BALLOT_SECRET` 없이는 투표자와 찬반 결과를 역추적할 수 없습니다.
* **익명 사유 분리**: `반대` 또는 `기권` 선택 시 한 줄 의견 입력란을 제공하되, `anonymous` 모드에서는 **작성자 직책·이름과 시각을 제거한 익명 보완 의견**으로 분리 표시합니다.

### 3.3 3중 협업 편집 및 낙관적 동시성 제어

* 모든 안건 본문은 고유 불변 `block_id`를 갖는 블록 배열(`blocks_json`)로 관리합니다.
* **지원하는 3가지 편집 방식**:
  1. **문단별 직접 수정 (`edit_scope = 'block'`)**: 단일 `block_id`만 모바일 바텀시트에서 수정해 즉시 새 리비전(`vN → vN+1`) 저장.
  2. **문단별·전체 댓글 (`agenda_comments`)**: 리비전 번호가 아닌 `block_id`에 고정 앵커링(`NULL`이면 문서 전체 댓글)되어 본문이 `v1 → v4`로 수정되어도 맥락이 유지됨.
  3. **문서 전면 수정 (`edit_scope = 'full'`)**: 제목, 메타데이터, 블록 추가·삭제·순서 이동·전체 본문을 일괄 수정해 새 리비전 저장.
* **동시 편집 충돌 방지 (Optimistic Concurrency)**:
  * 수정 요청은 직전 `expected_revision_no`를 함께 전송합니다.
  * 서로 다른 `block_id`를 동시에 수정한 경우에는 서버가 트랜잭션 내에서 자동 병합하여 새 리비전을 생성합니다.
  * **동일 `block_id` 또는 `full` 수정이 겹친 경우**에만 `409 Conflict`와 함께 `최신 저장 문구` vs `내 수정 문구`를 나란히 반환해 덮어쓰기 유실을 방지합니다.

### 3.4 승인 전(HTML 웹페이지) ↔ 승인 후(정식 문서 조판·출력) 물리 이원화

단순 워터마크 오버레이가 아니라 **렌더러·API 권한·인쇄 스타일을 물리적으로 분리**해 미승인 초안의 정식 공문·성명서 형태 유출과 오발송을 원천 차단합니다.

```mermaid
flowchart LR
    DATA[("D1 정본 데이터\nmeta_json + blocks_json")]

    subgraph PRE["승인 전 (drafting · voting · rejected)"]
        DISC["DiscussionHtmlRenderer\n• 모바일·PC 반응형 웹 문서 열람\n• 문단 수정 / 전면 수정 / 댓글 / Diff\n• 다수결 투표판 (voting 상태)\n• @media print 정식 양식 출력 비활성"]
    end

    subgraph GATE["서버 상태 검문소 (API & Print Gate)"]
        CHK{"status === 'approved' ?"}
    end

    subgraph POST["최종 승인 후 (approved 전용 해금)"]
        FORMAL["FormalDocumentRenderer\n• 공문: 문서번호 확정 + 직인 + A4 공문서 조판\n• 성명서: A2/A4 정식 조판 + union-portal 패키지\n• 자유안건: 정식 결의·공고문 A4 조판\n• 브라우저 고해상도 인쇄 / PDF 저장"]
    end

    DATA --> DISC
    DATA --> CHK
    CHK -->|"No (403 Forbidden)"| DENY["정식 미리보기 · 직인 · 인쇄 · 패키지 호출 차단"]
    CHK -->|"Yes (가결 확정)"| FORMAL
```

1. **서버 레벨 `403` 게이트**: 정식 문서 조판(`/api/agendas/:id/formal`), 위원장 직인 원본(`/api/agendas/:id/seal`), 내보내기 패키지(`/api/agendas/:id/export/*`)는 `status === 'approved'`가 아니면 무조건 `403 Forbidden`을 반환합니다.
2. **직인 비공개 격리**: 위원장 직인 원본 이미지는 R2 비공개 버킷에만 보관하며, `drafting`·`voting`·`rejected` 상태에서는 클라이언트로 절대 내려보내지 않습니다.
3. **`[표결 시작]` 시점 사전 형식 검증 (Pre-Vote Gate)**: 승인 후 본문 수정이 불가능하므로 표결 개시 직전에 정식 조판 필수 조건을 자동 검사합니다.
   * **공문(`official_letter`)**: `수신(receiver)`, `제목`, `본문 블록 1개 이상`, `공문 붙임(annex_official) 첨부파일`과 붙임 목록 일치 여부.
   * **성명서(`statement`)**: [statement-document.ts](../src/domain/statement-document.ts) 허용 규격(`intro`, `section`, `demands`, `closing` 구조 및 단일 `closing-block`, 마지막 행 `closing-text`) 유효성 통과 여부.
   * **자유안건(`freeform`)**: `제목`, `본문 블록 1개 이상`.
4. **승인 후 본문 영구 동결 + 출력 옵션만 허용**: 가결(`approved`) 시 본문은 영구 읽기 전용으로 전환되며, 정식 미리보기에서는 **출력 형식 옵션**(예: 공문 `위원장 직인 날인 포함 / 생략`, 성명서 `A2 대자보 규격 / A4 배포 규격`)만 선택할 수 있습니다. 가결 뒤 문구 수정이 필요하면 `[개정판 재상정]`으로 새 안건 또는 새 리비전·재표결 절차를 거칩니다.

### 3.5 수평적 운영위원 권한 및 감사 추적

* **전원 동등 권한**: 구분 없이 활성 운영위원(`is_active = 1`) 전원이 초안 등록, 문단/전면 수정, 댓글, 파일 첨부, 표결 개시, 잠금 해제·재수정, 수동 마감 확정, 공유 링크 재발급, 운영위 직책 목록·분실 PIN 초기화·직인 이미지 관리를 동등하게 수행합니다.
* **전 과정 감사 로그(`audit_events`)**: 동등 권한 체제의 책임성을 담보하기 위해 생성·수정·표결 제어·토큰 재발급·설정 변경·내보내기 행위마다 `actor_id`, `event_type`, `detail_json`, `created_at`을 불변 기록으로 남깁니다(단, `anonymous` 투표 시 개별 찬반 `choice` 값은 감사 로그에 절대 기록하지 않음).

---

## 4. 안건 생명주기 상태 머신 및 의결 정족수 규칙

### 4.1 상태 머신 (`drafting` ↔ `voting` → `approved` / `rejected`)

```mermaid
stateDiagram-v2
    [*] --> drafting : 안건 등록 (일반 초안)
    [*] --> voting : 안건 등록 ('즉시 표결' 선택, Pre-Vote 검증 통과 시 v1 잠금)

    drafting --> drafting : 문단 수정 / 전면 수정 (v1→v2→v3)\n문단·전체 댓글 작성 / 붙임 첨부
    drafting --> voting : [표결 시작] 클릭\n(Pre-Vote 검증 → 본문 잠금 · Round N 생성)

    voting --> voting : 운영위원 찬성 / 반대 / 기권 투표\n(마감 전 본인 표 변경 가능)
    voting --> drafting : [잠금 해제 및 재수정]\n(Round N을 'unlocked_for_edit'로 종료 보관 후 편집 재개)
    voting --> approved : 마감 확정 시 '재적 과반 찬성' 충족\n(공문번호 확정 · 정식 조판/직인/패키지 해금)
    voting --> rejected : 마감 확정 시 '재적 과반 찬성' 미달

    rejected --> drafting : [보완 후 재상정] 클릭 (새 리비전 편집)
```

### 4.2 온라인 정족수 및 마감 확정 규칙

[bylaws.md](../_source/union/bylaws.md) 제26조(일반결의: 재적인원 과반수 출석과 출석인원 과반수 찬성)의 취지를 비대면 운영에 맞춰 엄격히 적용하되, 소수 기습 가결을 막고 미투표 위원의 발언 기회를 보장합니다.

* **정족수 스냅샷 고정**: 표결 개시 시점의 활성 운영위원 수를 `quorum_total = M`으로 고정하고, 과반 기준선을 **`quorum_required = Math.floor(M / 2) + 1`**로 산출합니다.
* **가결 조건**: 마감 확정 시점의 `yes_count >= quorum_required`이면 `approved`, 미달이면 `rejected`.
* **과반 도달 후 대기 원칙**: `yes_count >= quorum_required`에 먼저 도달하더라도 미투표 위원이 남아 있고 마감시한 전이라면 즉시 조기 종료하지 않고 **`과반 찬성 도달 (마감 대기 — 미투표 K명)`** 상태를 유지합니다.
* **마감 확정 트리거 3가지**:
  1. **전원 투표 완료**: `participation_count === quorum_total`이 되는 즉시 트랜잭션 내 자동 확정.
  2. **마감시한 도래**: `now >= deadline_at` 경과 시 지연 마감 평가(Lazy Deadline Evaluation)로 첫 조회/액션 트랜잭션에서 자동 확정.
  3. **수동 마감 확정**: 운영위원이 `[표결 마감 확정]`을 실행한 경우(마감 전 수동 종료 시 확인 대화상자에 미투표 위원 명단 표시 및 `audit_events` 기록).

---

## 5. 데이터베이스 스키마 명세 (D1 SQLite 9개 테이블)

### 5.1 테이블 명세

| 테이블 | 주요 컬럼 및 타입 | 제약조건 · 인덱스 · 설명 |
| :--- | :--- | :--- |
| **`committee_members`** | `id` TEXT PK, `role_title` TEXT, `display_name` TEXT NULL, `unit_code` TEXT, `pin_hash` TEXT, `pin_salt` TEXT, `failed_attempts` INT, `locked_until` TEXT NULL, `is_active` INT, `sort_order` INT, `created_at` TEXT, `updated_at` TEXT | `role_title` 예: `위원장`, `사무국장`, `안양지부장`, `부평지부장`. 연락처·생년월일 컬럼 없음 |
| **`agendas`** | `id` TEXT PK, `share_token` TEXT UNIQUE, `doc_type` TEXT, `status` TEXT, `current_revision_no` INT, `current_round_no` INT, `official_doc_no` TEXT NULL UNIQUE, `approved_at` TEXT NULL, `created_by` TEXT FK, `created_at` TEXT, `updated_at` TEXT | `doc_type IN ('official_letter','statement','freeform')`, `status IN ('drafting','voting','approved','rejected')`, `INDEX(status, updated_at)` |
| **`agenda_revisions`** | `id` TEXT PK, `agenda_id` TEXT FK, `revision_no` INT, `title` TEXT, `meta_json` TEXT, `blocks_json` TEXT, `change_summary` TEXT, `edit_scope` TEXT, `edited_by` TEXT FK, `created_at` TEXT | `UNIQUE(agenda_id, revision_no)`, `edit_scope IN ('init','block','full','restore')` |
| **`agenda_comments`** | `id` TEXT PK, `agenda_id` TEXT FK, `block_id` TEXT NULL, `revision_no` INT, `author_id` TEXT FK, `body` TEXT, `is_resolved` INT, `created_at` TEXT | `INDEX(agenda_id, block_id, created_at)`, `block_id IS NULL`이면 문서 전체 댓글 |
| **`attachments`** | `id` TEXT PK, `agenda_id` TEXT FK, `r2_key` TEXT UNIQUE, `filename` TEXT, `mime_type` TEXT, `size_bytes` INT, `attachment_kind` TEXT, `uploaded_by` TEXT FK, `created_at` TEXT | `attachment_kind IN ('annex_official','reference')`, 허용 MIME(PDF·이미지·Office·HWP 등) 및 용량 상한 검증 |
| **`voting_rounds`** | `id` TEXT PK, `agenda_id` TEXT FK, `round_no` INT, `locked_revision_no` INT, `visibility_mode` TEXT, `quorum_total` INT, `quorum_required` INT, `deadline_at` TEXT, `started_by` TEXT FK, `closed_by` TEXT NULL FK, `close_result` TEXT NULL, `started_at` TEXT, `closed_at` TEXT NULL | `UNIQUE(agenda_id, round_no)`, `visibility_mode IN ('anonymous','reveal_after_close','live_named')`, `close_result IN ('approved','rejected','unlocked_for_edit')` |
| **`vote_participations`** | `round_id` TEXT FK, `member_id` TEXT FK, `first_voted_at` TEXT, `updated_at` TEXT | `PRIMARY KEY(round_id, member_id)` — 중복 투표 방지 및 참여/미투표 명단 전용 |
| **`vote_ballots`** | `id` TEXT PK, `round_id` TEXT FK, `ballot_hmac` TEXT, `member_id` TEXT NULL FK, `choice` TEXT, `reason` TEXT, `updated_at` TEXT | `UNIQUE(round_id, ballot_hmac)`, `choice IN ('yes','no','abstain')`. **`anonymous` 모드에서는 `member_id` 항상 `NULL` 강제** |
| **`audit_events`** | `id` TEXT PK, `agenda_id` TEXT NULL FK, `actor_id` TEXT NULL FK, `event_type` TEXT, `detail_json` TEXT, `created_at` TEXT | `INDEX(agenda_id, created_at)` — 설정·직인·공문번호·토큰·편집·표결 상태 변경 감사 로그 |

*(시스템 설정·직인 메타 및 연도별 공문 채번 카운터는 소규모 Key-Value 테이블 `app_settings`와 `doc_no_sequences(year PK, last_seq INT)`를 마이그레이션에 함께 추가해 원자적 채번을 보장할 수 있으며, `approved` 시점에만 `UPDATE ... RETURNING`으로 번호를 확정합니다.)*

### 5.2 문서 유형별 `meta_json` / `blocks_json` 스키마

모든 블록은 공통적으로 `{ blockId: string, kind: string, heading?: string, text?: string, items?: string[] }` 형태를 따릅니다.

1. **공문 (`official_letter`)**
   * `meta_json`: `{ receiver: string, via?: string, docDate: string, senderTitle: string, sealDefault: boolean, footerContact?: string }`
   * `blocks_json` `kind`: `paragraph`(본문 문단), `numbered_item`(번호 항목), `annex_note`(붙임 보충 문구 — 실제 `attachments` 중 `annex_official` 항목 자동 목록화 후 `끝.` 마감)
2. **성명서 (`statement`)** — [statement-document.ts](../src/domain/statement-document.ts) 100% 호환
   * `meta_json`: `{ slug: string, summary: string, publishedOn: string, eventOn?: string, topicIds: string[], titleLines?: string[] }`
   * `blocks_json` `kind`: `intro` → `section.intro-section`, `section` → `section > h2.section-title + p.body-text`, `demands` → `div.demands > ol > li`, `closing` → `div.closing-block > p.closing-highlight + p.closing-text`
3. **자유 서식 안건 (`freeform`)**
   * `meta_json`: `{ subtitle?: string, targetAudience?: string, issueDate?: string }`
   * `blocks_json` `kind`: `paragraph`, `section`, `bullet_list`, `quote`

---

## 6. API 엔드포인트 및 `union-portal` 연동 계약

### 6.1 REST API 라우트 명세

| 메서드 및 경로 | 인증 | 상태 제약 | 역할 |
| :--- | :---: | :---: | :--- |
| `POST /api/auth/pin-login` | 공개 | - | 직책(`member_id`) + PIN 검증, 서명 세션 쿠키 발급, 시도 제한 |
| `POST /api/auth/logout` | 세션 | - | 기기 세션 쿠키 삭제 |
| `GET /api/auth/me` | 선택 | - | 현재 세션 위원 직책 및 활성 운영위원 직책 목록(PIN 해시 제외) |
| `GET /api/agendas/by-token/:token` | **비밀링크** | 전체 | 반응형 HTML 열람용 정본 데이터, 댓글, 표결 현황(공개 모드 마스킹 적용). 지연 마감 평가 수행 |
| `GET /api/agendas/by-token/:token/revisions` | **비밀링크** | 전체 | 리비전 목록 및 어절/블록 Diff 조회 |
| `GET /api/agendas` | PIN 세션 | 전체 | 통합 안건함(`/inbox`): 탭 필터(`unvoted`, `active`, `archive`), 검색, 공문 대장 |
| `POST /api/agendas` | PIN 세션 | - | 새 안건 등록 (`drafting` 또는 Pre-Vote 통과 시 즉시 `voting`) |
| `PATCH /api/agendas/:id/blocks` | PIN 세션 | `drafting` | 다중 문단 누적·전체 편집 일괄 저장(`expectedRevisionNo` 기반 비충돌 자동 병합, 충돌 시 `409 multi_block_conflict`) |
| `PATCH /api/agendas/:id/blocks/:blockId` | PIN 세션 | `drafting` | 문단 직접 수정 (`expected_revision_no` 검증, 충돌 시 `409`) |
| `PUT /api/agendas/:id/full` | PIN 세션 | `drafting` | 문서 전면 수정 (`expected_revision_no` 검증, 충돌 시 `409`) |
| `POST /api/agendas/:id/comments` | PIN 세션 | `drafting`/`voting` | 문단(`block_id`) 또는 문서 전체 댓글 등록 |
| `POST /api/agendas/:id/attachments` | PIN 세션 | `drafting` | R2 파일 업로드 및 메타 등록(`annex_official`/`reference`) |
| `GET /api/attachments/:attachmentId` | 비밀링크 또는 세션 | 전체 | R2 서명 스트림 미리보기/다운로드(`X-Content-Type-Options: nosniff`) |
| `POST /api/agendas/:id/voting/start` | PIN 세션 | `drafting` | Pre-Vote 검증 통과 후 본문 잠금 및 `voting_rounds` 생성 |
| `POST /api/agendas/:id/voting/ballot` | PIN 세션 | `voting` | 찬성/반대/기권 및 사유 제출·변경(전원 완료 시 자동 확정) |
| `POST /api/agendas/:id/voting/unlock` | PIN 세션 | `voting` | 잠금 해제 및 재수정 전환(현재 라운드 `unlocked_for_edit` 보관) |
| `POST /api/agendas/:id/voting/close` | PIN 세션 | `voting` | 수동 마감 확정(재적 과반 판정 → `approved`/`rejected`, 공문 채번) |
| `POST /api/agendas/:id/reopen` | PIN 세션 | `rejected` | 보완 후 재상정(`drafting` 복귀) |
| `POST /api/agendas/:id/rotate-token` | PIN 세션 | 전체 | 비밀 공유 토큰 재발급(기존 URL 즉시 무효화) |
| `GET /api/agendas/:id/formal` | 비밀링크 또는 세션 | **`approved` 전용** | 정식 문서 조판 HTML 데이터(미승인 시 **`403 Forbidden`**, 공문은 로고·슬로건·`(경유)`·하단 행정표·토큰 범위 직인 URL 포함) |
| `POST /api/agendas/:id/formal/pdf` | 비밀링크 또는 세션 | **`approved` 전용** | 인앱 WebView 직접 다운로드용 정식 PDF 바이너리 임시 저장(`%PDF-` 헤더 검증, 미승인 시 **`403 Forbidden`**) |
| `GET /api/agendas/:id/formal/pdf/:pdfId` | 비밀링크 또는 세션 | **`approved` 전용** | 저장된 정식 PDF `attachment` 스트림 내려받기(`nosniff`, 토큰 재발급 시 기존 링크 즉시 `401` 차단) |
| `GET /api/agendas/:id/seal` | 비밀링크 또는 세션 | **`approved` 전용** | R2 위원장 직인 이미지 스트림(미승인 시 **`403 Forbidden`**, 토큰 재발급 시 기존 링크 즉시 `401` 차단) |
| `GET /api/agendas/:id/export/statement-package` | PIN 세션 | **`approved` 전용** | `union-portal`용 `*.body.html` + `catalog.json` 메타데이터 조각 |
| `GET /api/agendas/:id/export/mom-summary` | PIN 세션 | `approved`/`rejected` | `_source/mom/` 반영용 의결·수정이력 요약 마크다운(`.md`) |
| `GET /api/settings/committee` / `PATCH /api/settings/committee` | PIN 세션 | - | 운영위원 직책 추가/비활성화, 본인 PIN 변경, 동료 분실 PIN 초기화, 발신 명의·직인 업로드 |

### 6.2 `union-portal` 연동 규격

1. **공문 자동 채번**: `approved` 전환 시 연도별 원자적 시퀀스로 `물류노조 제YYYY-NN호`(예: `물류노조 제2026-15호`) 확정 부여. [bylaws.md](../_source/union/bylaws.md) 제31조에 따라 발신 명의는 `우체국물류지원단 물류노동조합 위원장`.
2. **성명서 반입 패키지 (`*.body.html` + `catalog.json` 조각)**:
   * [_source/statement/README.md](../_source/statement/README.md) 및 [src/domain/statement-document.ts](../src/domain/statement-document.ts) 허용 태그(`section`, `h2`, `p`, `div`, `ol`, `ul`, `li`, `strong`, `em`, `br`, `a`)와 허용 클래스(`intro-section`, `section-title`, `body-text`, `no-indent`, `demands`, `closing-block`, `closing-highlight`, `closing-text`)만 생성하고, 스크립트·인라인 스타일·이벤트 속성은 전면 차단합니다.
   * 함께 생성되는 `catalog.json` 조각은 `id: "statement:<slug>"`, `category: "statement"`, `route: "statement/<slug>.html"`, `workflow: { status: "approved", visibility: "unlisted" }` 기본값으로 제공되어 `union-portal` 로컬에서 검증·빌드 후 공개합니다.
3. **회의록(`mom`) 반영용 요약 마크다운**:
   ```markdown
   ### 서면결의 보고: [공문] 안양사업소 휴게시간 보장 단체교섭 요구의 건
   - **문서번호 / 상태**: 물류노조 제2026-15호 · 최종 가결 (`2026-12-21`)
   - **수정 이력**: v1(초안) → v3(최종안, 문단 수정 2회 반영)
   - **표결 결과**: 재적 7명 / 참여 7명 · 찬성 6 · 반대 1 · 기권 0 (비공개 무기명)
   ```
   *(공개 포털 반입 시에는 `audit:privacy` 및 `ADR-0003` 차등 공개 기준을 그대로 적용합니다.)*

---

## 7. 모바일 퍼스트 UI/UX 상세 설계

### 7.1 시각 체계 ([DESIGN.md](../DESIGN.md) "Broadsheet & Ledger" 계승)

* **지면 · 다크모드**: 라이트 모드 미색 장부 바탕(`#F6F3EC` canvas · `#FDFCF9` sheet · `#EDE8DE` well) + 야간·교대근무 열람을 위한 심야 네이비 다크모드(`#0C0E17` · `#141826`). **단, `approved` 전용 정식 문서 미리보기와 `@media print` 지면은 다크모드에서도 순백 종이색(`#FFFFFF` / `#111111` 본문)으로 고정**합니다.
* **상태별 3px 상단 색 괘선 + 한글·아이콘 병기(색상 단독 표시 금지)**:
  * `검토·수정 중 (v3)` — 지부 황토(`#94530A`)
  * `표결 진행 중 (본문 잠금)` — 유니언 코발트(`#0F3899`)
  * `최종 가결 · 정식 출력 가능` — 조합비 녹색(`#1D6B39`)
  * `부결 / 보완 필요` — 연대 진홍(`#B42318`)
* **타이포그래피 · 터치 규격**: `Pretendard Variable`(UI·일반 본문·공문) + `IBM Plex Sans KR`(성명서 정식 조판), `word-break: keep-all`, 본문 최소 `16px`(`1rem` — 카톡 인앱 브라우저 자동 줌 방지 및 가독성 확보), 모든 버튼·탭 높이 `44px~48px` 이상.

### 7.2 단톡방 ↔ 웹앱 왕복 사용자 여정

```mermaid
sequenceDiagram
    actor A as 기안 운영위원
    participant W as 물류노조 의사결정 지원 웹앱
    participant K as 카카오톡 운영위 단톡방
    actor B as 동료 운영위원들

    A->>W: 1. PIN 확인 후 공문/성명서 초안(v1) 등록
    W-->>A: 공유 카드 또는 '[초안 검토요청] 안내문구+비밀링크' 1탭 복사
    A->>K: 2. 단톡방에 공유
    K->>B: 3. 링크 탭 (카톡 인앱 브라우저 반응형 HTML 즉시 열람)
    B->>W: 4. 문단 탭 → [문단 수정(v2)] / [댓글] (최초 1회만 PIN)
    B->>K: 5. (선택) '[v2 수정반영 안내]' 1탭 복사해 공유
    A->>W: 6. Pre-Vote 검증 통과 후 [표결 시작(본문 잠금)]
    A->>K: 7. '[표결 시작 · 마감 안내]' 단톡방 공유
    B->>W: 8. 하단 고정바 [찬성 / 반대 / 기권] 투표
    W-->>A: 9. 전원 완료 또는 마감 확정 → '최종 가결' & 공문번호·정식 조판 해금
    A->>W: 10. 정식 공문 A4 PDF / 성명서 패키지 / 회의록 요약서(.md) 출력
```

### 7.3 핵심 화면 모바일 와이어프레임 (5대 화면)

#### 화면 1. 승인 전 — 연속 문서 지면 + 터치 플로팅 툴바 + 그 자리 인라인 편집 (`양식 미리보기` 탭 제거)

* **연속 문서 지면**: 문단별 카드 테두리·`#p1`·반복 버튼을 제거하고 하나의 문서 시트 안에 머리말·메타·본문을 끊김 없이 배치합니다.
* **조용한 신호(Quiet Signals)**: 댓글이 1개 이상 달린 문단만 우측 끝에 `[💬 N]` 미니 배지를 표시하고, 초안(`v1`) 대비 수정·추가된 문단은 좌측에 은은한 황토색 변경 표시선을 둡니다.
* **터치 인터랙션 & 인라인 편집**: 문단을 탭하면(텍스트 드래그 복사 중에는 동작하지 않음) 배경 하이라이트 + 좌측 코발트 포커스 선과 함께 아래 글자를 밀어내지 않는 **플로팅 미니 툴바(`[✎ 수정] | [💬 댓글] | [✕]`)**가 떠오르며, `[✎ 수정]`을 누르면 팝업 대신 **그 문단 자리가 자동 높이 입력칸으로 펼쳐져 앞뒤 문맥을 보며 즉시 수정**합니다.
* **비개발자 폼 에디터**: `[+ 새 안건 작성]`과 `[문서 전체·순서 편집]`은 JSON 입력 없이 한글 메타 입력칸과 문단 추가·순서 이동(`↑`/`↓`)·삭제 폼으로 제공합니다.

```text
┌──────────────────────────────────────────┐
│ [안건함]  물류노조 의사결정 지원   [안양지부장 ▾] │
├──────────────────────────────────────────┤
│ [ ● 웹 본문 열람·수정 ]    [ 변경 이력 (v3) ] │
├──────────────────────────────────────────┤
│ ━━━ (3px 황토 괘선 · 단일 연속 문서 시트) ━ │
│ [공문 · 검토·수정 중]  v3                   │
│ 안양사업소 휴게시간 보장 단체교섭 요구의 건   │
│ 수신: 재단법인 우체국물류지원단 이사장        │
│ 참조: 노사협력팀장 · 시행(예정): 2026-12-22  │
│ ──────────────────────────────────────── │
│ ℹ 문단을 터치하면 그 자리에서 수정·댓글 가능 │
│                                          │
│ ▌1. 귀 단의 무궁한 발전과 노사 상생을 기원  │ ← 좌측 황토 변경선(수정됨)
│ ▌합니다. 본 조합은 단체협약 제38조 제2항에   │
│ ▌따라 협의를 요청합니다.          [💬 2]  │ ← 댓글 있는 문단만 배지
│                                          │
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ │
│ ┃         ┌──────────────────────┐     ┃ │ ← 무밀림 플로팅 알약 툴바
│ ┃         │ ✎ 수정 │ 💬 댓글 │ ✕ │     ┃ │
│ ┃         └──────────────────────┘     ┃ │
│ ┃ 2. 교섭 요구 일시 및 장소: 2026. 12. ┃ │ ← 터치 시 하이라이트
│ ┃ 28. 본사 회의실.                     ┃ │   + 좌측 3px 코발트 선
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │
│                                          │
│ 3. 회신 요청 사항: 접수 후 7일 이내 회신.   │
├──────────────────────────────────────────┤
│ ┌─ 📎 붙임 · 참고파일 (2) ────────────────┐ │
│ │ [공문붙임] 단협_38조_비교표.pdf   [열람] │ │
│ │ [내부참고] 현장_휴게실_사진.jpg   [열람] │ │
│ └────────────────────────────────────────┘ │
│ ┌─ 💬 문서 전체 의견 (1) ─────────────────┐ │
│ │ [ ☷ 문서 전체·순서 편집 ]  [ 링크 재발급 ]│ │
│ └────────────────────────────────────────┘ │
│ ℹ 정식 문서 미리보기 및 인쇄/PDF 출력은      │
│   다수결 최종 승인(가결) 후 활성화됩니다.     │
├──────────────────────────────────────────┤
│ [ 카톡 공유·문구복사 ]  [ ★ 표결 시작(잠금) ] │
└──────────────────────────────────────────┘
```

#### 화면 2. 표결 시작 설정 시트 & 표결 진행 현황판 / 하단 투표바

```text
┌─ [표결 시작 설정 (바텀시트)] ─────────────────┐
│ 현재 버전(v3)으로 본문을 잠그고 투표를 시작합니다│
│ • Pre-Vote 형식 검증: ✔ 통과 (수신·본문·붙임) │
│ • 의결 기준: 재적 7명 중 과반(4명 이상) 찬성   │
│ • 표결 공개 방식 (안건별 선택):               │
│   (●) 비공개(무기명) [기본] — 참여 명단만 공개 │
│   ( ) 종료 후 기명 공개 — 마감 뒤 찬반 공개   │
│   ( ) 실시간 기명 공개 — 투표 즉시 찬반 공개   │
│ • 마감 시한: [ 내일 18:00 ] [+24시간] [+48시간]│
│        [ 본문 잠금 및 표결 개시하기 ]         │
└──────────────────────────────────────────┘

┌─ 표결 현황판 (voting 상태 본문 상단 고정) ────┐
│ ━━━ (3px 코발트 괘선) ━━━━━━━━━━━━━━━━━━━ │
│ 🔒 표결 진행 중 (v3 본문 잠금 · 비공개 무기명) │
│ 마감: 12.21(월) 18:00 · 참여 5 / 7명 (과반 4)│
│ [██████████████░░░░░░] 찬성 4 · 반대 1 · 기권 0│
│ → 과반 찬성 도달 (미투표 위원 참여 대기 중)    │
│ • 미투표(2): 부평지부장, 정책기획국장          │
│ • 익명 보완 의견(1): "시행일 1일 조정 필요"    │
└──────────────────────────────────────────┘
... (잠긴 v3 반응형 HTML 본문·붙임·전체 의견 열람) ...
┌──────────────────────────────────────────┐
│ [📋 미투표 독려 문구 복사] [단톡방 공유]   │
├──────────────────────────────────────────┤
│ ⚙ 표결 라운드 관리 (잠금해제·조기 마감) ▾ │ ← 기본 접힘
│  (펼치면 [잠금해제·재수정] [표결 조기 마감])│
└──────────────────────────────────────────┘
┌─ 하단 고정 투표 액션바 ───────────────────────┐
│  [ ○ 찬성 ]    [ ○ 반대 ]    [ ○ 기권 ]     │
└──────────────────────────────────────────┘
```

#### 화면 3. 단톡방 공유 및 상황별 안내문구 1탭 복사 시트

```text
┌─ 단톡방 공유하기 ───────────────────────────┐
│ [ 💬 공유 창 열기 (카카오톡 등으로 바로 전달) ]│
│ ──────────────────────────────────────── │
│ 상황별 단톡방 안내문구 1탭 복사:               │
│  [초안검토] [v3수정알림] [●표결독려] [결과공지] │
│ ┌──────────────────────────────────────┐ │
│ │ [운영위 표결 독려]                      │ │
│ │ 안건: 안양사업소 휴게시간 보장 교섭 요구 공문│ │
│ │ 현황: 재적 7명 중 5명 투표 완료           │ │
│ │ (미투표: 부평지부장, 정책기획국장)         │ │
│ │ 마감: 12/21(월) 18:00                  │ │
│ │ 아래 링크에서 본문 확인 후 투표 부탁드립니다│ │
│ │ https://vote.example.org/d/k9Xm2pQ7...│ │
│ └──────────────────────────────────────┘ │
│            [ 📋 위 문구 복사하기 ]          │
└──────────────────────────────────────────┘
```

#### 화면 4. PIN 인증 `운영위 통합 안건함` (`/inbox`)

```text
┌──────────────────────────────────────────┐
│ 물류노조 운영위 통합 안건함   [안양지부장 ▾] [⚙]│
├──────────────────────────────────────────┤
│ [ + 새 안건 작성 (공문 / 성명서 / 자유안건) ]  │
├──────────────────────────────────────────┤
│ [내 미투표 (1)]  [진행중 (2)]  [완료·대장 (14)]│
├──────────────────────────────────────────┤
│ ━━ (코발트) 🔒 표결중 · 마감 19시간 전 ━━━━━━ │
│ [성명서] 연말 물량 폭증 안전인력 충원 촉구 성명│
│ 참여 4/7명 · 비공개 무기명        [투표하기] │
├──────────────────────────────────────────┤
│ ━━ (녹색) ✔ 최종 가결 · 물류노조 제2026-14호 ━ │
│ [공문] 2026년 임금협약 본교섭 개최 요구의 건   │
│ 2026.12.18 가결 (찬성 6 / 반대 0 / 기권 1)   │
│ [ 📄 정식 문서·PDF ]    [ 📝 회의록 요약.md ] │
└──────────────────────────────────────────┘
```

#### 화면 5. 최종 승인 후 (`approved`) — 정식 문서 미리보기·출력 센터 해금

```text
┌──────────────────────────────────────────┐
│ [안건함]  물류노조 의사결정 지원   [안양지부장 ▾] │
├──────────────────────────────────────────┤
│ ━━━ (3px 조합비 녹색 괘선) ━━━━━━━━━━━━━━━ │
│ ✔ 최종 가결 확정 (찬성 5 / 반대 1 / 기권 0)  │
│ 문서번호 확정: 물류노조 제2026-15호          │
├──────────────────────────────────────────┤
│ [ ● 정식 문서 미리보기·출력 ] [ 논의·의결 기록 ]│
├──────────────────────────────────────────┤
│ 출력 옵션: [✔ 위원장 직인 날인]  [용지: A4]   │
│  ┌────────────────────────────────────┐  │
│  │     우체국물류지원단 물류노동조합      │  │
│  │   ════════════════════════════════ │  │
│  │   문서번호: 물류노조 제2026-15호       │  │
│  │   시행일자: 2026. 12. 22.           │  │
│  │   수    신: 재단법인 우체국물류지원단장 │  │
│  │   참    조: 노사협력팀장              │  │
│  │   제    목: 안양사업소 휴게시간 보장...│  │
│  │   ──────────────────────────────── │  │
│  │   1. 귀 단의 무궁한 발전과...        │  │
│  │   붙임  1. 단협 38조 비교표 1부. 끝.  │  │
│  │                                    │  │
│  │   우체국물류지원단 물류노동조합 위원장 [직인]
│  └────────────────────────────────────┘  │
├──────────────────────────────────────────┤
│ [ 🖨 인쇄 / 정식 PDF 저장 ]                  │
│ [ 📦 union-portal 패키지 ] [ 📝 요약.md ]   │
│ [ 💬 단톡방에 '가결 완료' 안내 공유 ]         │
└──────────────────────────────────────────┘
```

### 7.4 승인 전 vs 승인 후 기능 대조표

| 구분 | 승인 전 (`drafting` / `voting` / `rejected`) | 최종 승인 후 (`approved`) |
| :--- | :--- | :--- |
| **문서 열람 형태** | **반응형 HTML 웹페이지** (카톡 인앱 브라우저 최적화) | **정식 문서 조판 미리보기** (A4 공문 / A2·A4 성명서 / 결의문) + `논의·의결 기록` 탭 |
| **본문 수정 · 댓글** | `drafting` 가능 (`voting` 시 본문 잠금) | **영구 동결** (개정 필요 시 새 안건/재상정) |
| **공문 번호 · 직인** | 미채번 · R2 직인 접근 **`403` 차단** | `물류노조 제YYYY-NN호` 확정 채번 · 직인 합성 ON/OFF 허용 |
| **인쇄 · 산출물** | **비활성** (초안 유출·오발송 원천 방지) | **정식 A4/A2 인쇄·PDF**, **`union-portal` 성명서 패키지**, **회의록 요약 `.md`** 해금 |
