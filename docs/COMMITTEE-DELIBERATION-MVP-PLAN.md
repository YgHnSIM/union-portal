# 운영위원회 초안 협업·다수결 의결 시스템 MVP 구현 계획

> **관련 문서**: [설계 명세서](./COMMITTEE-DELIBERATION-DESIGN.md) · [ADR-0008](./adr/0008-committee-deliberation-serverless-boundary.md)
>
> **목표**: 카카오톡 단톡방에서 링크 하나로 즉시 열람하고, 직책+PIN으로 문단·전면 수정 및 다수결 투표를 진행한 뒤, **최종 가결(`approved`) 시에만 정식 공문·성명서 조판과 출력·연동 패키지를 해금**하는 Cloudflare 무료 티어 서버리스 웹앱의 MVP를 5단계(Milestone 1~5)로 구축합니다.

---

## 1. 저장소 및 워크스페이스 배치 전략

| 배치 방식 | 장점 | 주의점 / 격리 조건 | 권장 여부 |
| :--- | :--- | :--- | :---: |
| **A. 별도 비공개 저장소 독립 폴더**<br>(예: `C:\union-committee`) | • 공개 저장소인 `union-portal`과 보안 경계·배포 파이프라인(Cloudflare Pages)이 물리적으로 분리됨<br>• 내부 공문 조판 템플릿·설정 파일·도메인 주소가 공개 Git 이력에 남지 않음<br>• `union-portal`의 `check:ci`·`audit:privacy` 영향 제로 | • 성명서 반입 시 다운로드 패키지(`*.body.html` + `catalog.json` 조각)를 `union-portal`로 복사(Phase 2에서 CLI 연동 가능)<br>• 공통 디자인 토큰·성명서 AST 규칙은 초기 복제 후 계약 테스트로 동기화 | **권장** |
| **B. `union-portal` 하위 워크스페이스**<br>(예: `apps/committee/`) | • 단일 저장소에서 `src/domain/statement-document.ts`와 `DESIGN.md` 토큰을 직접 참조 가능 | • 현재 `union-portal`이 공개 저장소라면 운영위 도구 코드·내부 양식이 함께 노출될 수 있음<br>• `.github/workflows/pages.yml`·`tsconfig.json`·`.gitignore`·`pre-push` 훅 분기 필요 | 대안 (저장소 비공개·별도 브랜치 전제 시) |

---

## 2. MVP 기술 스택 및 제안 폴더 트리

### 2.1 기술 스택 (외부 네이티브 의존성 제로)

* **런타임 & 호스팅**: Cloudflare Pages + Pages Functions (Workers Runtime, TypeScript, Node.js 22 LTS 호환)
* **정본 DB**: Cloudflare D1 (Serverless SQLite) + Drizzle ORM + 명시적 SQL 마이그레이션 (`drizzle/`)
* **파일 스토리지**: Cloudflare R2 비공개 버킷 (`AttachmentBlobStorage` 추상화; 로컬 개발·테스트는 `LocalFileStorage` 구현체 사용)
* **암호화 & 인증**: Web Crypto API 표준만 사용 (`PBKDF2-SHA256` PIN 해시 + 개별 `pin_salt`, `HMAC-SHA256` 세션 쿠키·무기명 `ballot_hmac`, `crypto.getRandomValues` 144-bit 공유 토큰)
* **테스트**: Node.js 내장 `node --test` + 인메모리/임시 SQLite(libsql 또는 D1 miniflare 로컬 DB)

### 2.2 제안 폴더 트리

```text
union-committee/
├─ wrangler.toml                   # Cloudflare Pages · D1 · R2 바인딩 (시크릿 제외)
├─ package.json
├─ tsconfig.json
├─ drizzle/
│  └─ 0001_initial_schema.sql      # 9개 핵심 테이블 + app_settings + doc_no_sequences
├─ src/
│  ├─ domain/                      # 순수 도메인 계층 (외부 I/O 무의존)
│  │  ├─ types.ts                  # 안건·블록·리비전·투표·감사로그 타입
│  │  ├─ quorum.ts                 # 과반 기준·전원완료·마감시한 판정
│  │  ├─ diff.ts                   # 블록/어절 단위 한국어 Diff
│  │  ├─ doc-number.ts             # 물류노조 제YYYY-NN호 포맷·채번 규칙
│  │  ├─ pre-vote-check.ts         # 표결 개시 전 문서 유형별 필수 항목 검증
│  │  └─ statement-bridge.ts       # union-portal statement-document 호환 변환·검증
│  ├─ storage/                     # 추상 인터페이스 및 어댑터
│  │  ├─ repositories.ts           # DeliberationRepositories 포트
│  │  ├─ blob-storage.ts           # AttachmentBlobStorage 포트
│  │  ├─ d1/                       # Cloudflare D1 + Drizzle 구현체
│  │  └─ local/                    # 테스트·로컬용 SQLite/파일 구현체
│  ├─ services/                    # 유스케이스 계층
│  │  ├─ crypto.ts                 # PBKDF2 PIN 해시, HMAC 세션, ballot_hmac, 난수 토큰
│  │  ├─ auth-service.ts           # 로그인, 시도 제한, 세션 검증
│  │  ├─ agenda-service.ts         # 생성, 블록/전면 수정(낙관적 잠금), 댓글, 첨부
│  │  ├─ voting-service.ts         # 표결 시작, 투표/변경, 잠금 해제, 지연/수동 마감
│  │  └─ export-service.ts         # approved 전용 직인·패키지·회의록 요약(.md)
│  └─ renderers/                   # 승인 전/후 물리 이원화 렌더러
│     ├─ discussion-html.ts        # 승인 전 순수 반응형 HTML 웹 렌더러
│     ├─ formal-official.ts        # approved 전용 공문 A4 조판 (직인 ON/OFF)
│     ├─ formal-statement.ts       # approved 전용 성명서 A2/A4 조판
│     └─ formal-freeform.ts        # approved 전용 자유안건 결의문 조판
├─ functions/
│  ├─ api/                         # Cloudflare Pages Functions REST 엔드포인트
│  └─ d/[[token]].ts               # OG 비노출 메타 주입 및 SSR/SPA 진입
├─ public/                         # 정적 자산 및 모바일 퍼스트 프론트엔드
│  ├─ index.html                   # /inbox 통합 안건함 및 /d/:token 라우트 셸
│  ├─ styles/
│  │  ├─ tokens.css                # DESIGN.md "Broadsheet & Ledger" 라이트/다크 토큰
│  │  ├─ app.css                   # 승인 전 협업 모바일 UI (16px+, 44px+ 터치)
│  │  └─ formal-print.css          # approved 전용 #FFFFFF A4/A2 @media print 규격
│  └─ js/                          # 경량 모듈형 UI (협업뷰·표결·공유·안건함·정식출력)
├─ scripts/
│  └─ seed-committee.ts            # 초기 운영위원 직책·임시 PIN 시드 (개인 연락처 무포함)
└─ test/
   ├─ domain.test.ts               # 정족수·Diff·Pre-Vote·성명서 AST 호환 테스트
   ├─ api-security.test.ts         # 403 게이트·무기명 분리·낙관적 잠금·Rate Limit 테스트
   └─ e2e-flow.test.ts             # 초안→수정→표결→마감→정식출력 전 주기 테스트
```

---

## 3. MVP 범위 정의 (Phase 1 핵심 vs Phase 2 확장)

### 3.1 Phase 1 (MVP) 즉시 가동 단순화 전략

1. **카카오톡 공유 — 무심사·무비용 즉시 동작**: 별도 카카오 앱 심사나 유료 알림톡 없이 **Web Share API(`navigator.share`) + 상황별 단톡방 안내문구 1탭 복사 + 본문 비노출 OG 태그**로 단톡방 왕복 흐름을 완성합니다.
2. **마감 확정 — 별도 Cron Worker 없는 지연 평가**: `Lazy Deadline Evaluation` 방식으로 마감시한(`deadline_at`) 경과 후 첫 조회·액션 트랜잭션에서 자동 마감 확정(공문 채번 포함)을 수행하고, 수동 마감 확정도 병행합니다.
3. **PDF 출력 — 브라우저 네이티브 `@media print` 순백 조판**: 서버 헤드리스 브라우저 비용 없이 `DESIGN.md`의 인쇄 규칙(다크모드에서도 `#FFFFFF` 고정)을 적용해 스마트폰·PC에서 즉시 고해상도 A4/A2 PDF 저장 및 인쇄를 지원합니다.

### 3.2 Phase 2 (추후 확장)

* 카카오 JS SDK 커스텀 링크 카드(공유 템플릿 ID 연동)
* Cloudflare Cron Triggers 기반 마감 임박 안내·정시 자동 마감 배치
* `union-portal` 측 `npm run union -- import-statement <zip>` 자동 반입 및 개인정보 검사 통합 CLI

---

## 4. 5단계 구현 마일스톤 및 완료 기준 (DoD)

### Milestone 1 — DB 스키마 & 순수 도메인 규칙 (`drizzle/`, `src/domain/`)

* **작업**:
  * `0001_initial_schema.sql`: 9개 핵심 테이블 + `app_settings` + `doc_no_sequences` 마이그레이션 작성.
  * `quorum.ts`(재적 과반 계산, 과반 도달 대기, 전원 완료/마감시한 판정), `diff.ts`(블록·어절 한국어 Diff), `doc-number.ts`(`물류노조 제YYYY-NN호`), `pre-vote-check.ts`(공문/성명서/자유안건 표결 전 필수 검증), `statement-bridge.ts`(`src/domain/statement-document.ts` 허용 태그·클래스 호환 검증기) 구현.
* **완료 기준(DoD)**: `test/domain.test.ts`에서 정족수 경계값(재적 5/6/7/8명), Pre-Vote 누락 차단, 성명서 AST 위반 차단, 한국어 Diff, 채번 포맷이 100% 통과하고 `src/domain/` 내 외부 I/O import가 0건임.

### Milestone 2 — 저장소 어댑터, 암호화 인증 & 백엔드 API (`src/storage/`, `src/services/`, `functions/api/`)

* **작업**:
  * `DeliberationRepositories`·`AttachmentBlobStorage` 포트 및 D1/R2 어댑터, 테스트용 로컬 어댑터 구현.
  * `crypto.ts`·`auth-service.ts`: `PBKDF2-SHA256` PIN 검증, `HttpOnly; Secure; SameSite=Lax` 서명 세션, 5회 연속 실패 일시 잠금, 144-bit 공유 토큰 생성/재발급.
  * 안건·리비전(`expected_revision_no` 병합 및 `409 Conflict`)·댓글(`block_id` 고정)·첨부(MIME/용량 검증)·표결(`vote_participations`/`vote_ballots` 물리 분리 및 `anonymous` 모드 `member_id = NULL`)·감사 로그 서비스 및 REST API 구현.
  * **`status === 'approved'` 전용 `403 Forbidden` 게이트**(`/formal`, `/seal`, `/export/statement-package`) 적용.
* **완료 기준(DoD)**: `test/api-security.test.ts`에서 ① 미승인 상태 `/formal`·`/seal`·`/export/*`의 `403` 차단 ② `anonymous` DB 행 내 `member_id IS NULL` 및 표 변경 동작 ③ `reveal_after_close` 표결 중 선택 마스킹 ④ 서로 다른 문단 병합 및 동일 문단 `409` 충돌 반환 ⑤ 5회 PIN 오류 잠금 모두 통과.

### Milestone 3 — 승인 전 반응형 HTML 협업·표결 모바일 웹 UI (`public/`, `src/renderers/discussion-html.ts`)

* **작업**:
  * `tokens.css`·`app.css`: `DESIGN.md` "Broadsheet & Ledger" 라이트/다크 토큰, 3px 상단 상태 괘선, 본문 `16px+`, 터치 타깃 `44px+`.
  * `/d/:shareToken` 반응형 웹 열람 화면(**`양식 미리보기` 탭 미포함**, `@media print` 정식 출력 차단), 문단 직접 수정 바텀시트, 전면 수정 화면, `block_id` 댓글 및 변경 이력 Diff 뷰, 첨부파일 업로드·열람 UI.
  * `[표결 시작]` 설정 시트(Pre-Vote 검증 표시, 3종 공개 모드, 마감시한), 표결 현황판·익명 보완 의견·하단 고정 투표바, 상황별 단톡방 안내문구 1탭 복사 및 공유 시트.
  * PIN 인증 `/inbox` 통합 안건함(내 미투표 / 진행중 / 완료·공문 대장) 및 `[⚙ 운영위 설정]`(직책·PIN 변경/초기화·발신 명의·직인 업로드).
* **완료 기준(DoD)**: 360px·390px 모바일 뷰포트에서 가로 스크롤 없이 모든 버튼이 `44px+`이며, 미인증 열람 → 최초 1회 PIN → 문단 수정 → 댓글 → 표결 시작 → 투표 전 과정이 새로고침 후에도 유지됨.

### Milestone 4 — 최종 승인(`approved`) 전용 정식 문서 렌더러 & 내보내기 센터 (`src/renderers/formal-*.ts`)

* **작업**:
  * `formal-official.ts` + `formal-print.css`: `approved` 시 확정 공문 번호(`물류노조 제YYYY-NN호`)와 R2 직인(ON/OFF 옵션)을 합성한 순백 A4 공문서 조판 및 `@media print` PDF 출력.
  * `formal-statement.ts`: `approved` 성명서 A2/A4 정식 조판 + `union-portal` 반입 패키지(`<slug>.body.html` + `catalog.json` 메타데이터 조각) 다운로드.
  * `formal-freeform.ts`: 자유안건 결의·공고문 A4 조판.
  * `mom` 회의록 반영용 의결·수정이력 요약서(`.md`) 다운로드/복사(공개 모드 준수).
* **완료 기준(DoD)**: 가결 직후 화면이 `정식 문서 미리보기·출력` 탭으로 전환되고, 다크모드에서도 인쇄 지면이 `#FFFFFF` 순백으로 유지되며, 생성된 성명서 `*.body.html`이 `union-portal`의 `analyzeStatementFragment()` 규격 검사를 오류 없이 통과함.

### Milestone 5 — 시드 도구, E2E 검증 & Cloudflare 무료 티어 배포 (`scripts/`, `wrangler.toml`)

* **작업**:
  * `scripts/seed-committee.ts`: 초기 운영위원 직책 목록·임시 PIN 시드(가상·직책 데이터만 사용, 개인 연락처 없음).
  * `test/e2e-flow.test.ts`: 공문·성명서·자유안건 생성 → 동시 문단 수정 → 댓글 → 표결(`anonymous`/`reveal_after_close`/`live_named`) → 잠금 해제 재수정 → 재투표 가결 → 정식 조판·내보내기 전 주기 검증.
  * Cloudflare D1/R2 생성, Secrets(`SESSION_SECRET`, `BALLOT_SECRET`) 주입, 마이그레이션 적용, 배포 및 롤백 체크리스트 문서화.
* **완료 기준(DoD)**: 로컬 `wrangler pages dev`와 실배포 무료 티어 환경에서 단톡방 인앱 브라우저 열람·수정·투표·가결·PDF 출력 전 흐름을 확인하고, `union-portal`에 반입한 테스트 성명서가 기존 빌드를 통과함.

---

## 5. 보안·품질 수용 기준 체크리스트 (Acceptance Criteria)

- [ ] **Zero-Contact-PII**: D1 스키마·시드·API 응답·로그 어디에도 전화번호·생년월일·개인 이메일이 존재하지 않는다.
- [ ] **승인 전 차단**: `drafting`·`voting`·`rejected` 상태에서 `/formal`, `/seal`, `/export/statement-package` 호출이 모두 `403`으로 거부되고 화면·인쇄에 정식 양식이 나타나지 않는다.
- [ ] **무기명 보장**: `anonymous` 모드 투표 시 `vote_ballots.member_id`가 항상 `NULL`이며, DB 조회만으로 개인별 찬반을 역추적할 수 없으면서도 본인 표 변경은 정상 동작한다.
- [ ] **동시성·이력 무결성**: 다른 문단 동시 수정은 자동 병합되고 동일 문단 충돌은 `409`로 안내되며, 본문이 여러 번 수정되어도 `block_id` 댓글 맥락이 보존된다.
- [ ] **외부 노출 차단**: 모든 응답에 `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`가 포함되고, OG 메타 태그에 안건 본문이 노출되지 않으며, 토큰 재발급 즉시 기존 URL이 무효화된다.
- [ ] **`union-portal` 호환성**: 가결된 성명서 `*.body.html`이 허용 태그·클래스 규칙을 만족하고, 회의록 요약 `.md`가 `_source/mom/` 서면결의 항목에 그대로 반입된다.
- [ ] **모바일·야간 가독성**: `360px` 폭에서 본문 `16px+`·터치 타깃 `44px+`, 라이트/다크 전환 정상, 정식 문서 인쇄 지면 `#FFFFFF` 고정.
