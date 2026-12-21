---
status: accepted
---

# 기관 거버넌스 정규화(`organs` · `organ_memberships`), 감사 배석자 비정족수 규칙 및 서명 기반 운영위원 동기화

기존 `union.db`에는 운영위원회 의결권자 여부를 명시하는 모델이 없어 `person_roles.role_scope`에 `'committee'`(특별기구인 선관위)가 혼재돼 있었고, 비공개 의결 앱(`apps/committee`)은 별도의 `committee_members` 테이블을 수동 관리해 겸직자 중복 계상 및 두 DB 간 불일치(Split-Brain) 위험이 있었다. 이에 규약 제13조·제23조에 맞춰 **`organs` 및 `organ_memberships` 테이블(Model B)** 로 공식 기관 소속을 정규화하고, `role_scope`의 `'committee'`를 `'special_committee'`로 정비한다. 내부 감사(`M-0041`) 및 외부감사(`E-0001`)는 `OP_COMMITTEE`에서 **`seat_type = 'observer'`**(열람·댓글만 가능한 배석자, 표결 정족수 불산입)로 부여하고, `union.db`를 단일 쓰기 정본(SSOT)으로 삼아 비식별 거버넌스 슬라이스만 **`HMAC-SHA256` 서명된 `POST /api/admin/sync-roster` API(및 로컬 SQLite 어댑터)** 로 `apps/committee`에 단방향 동기화한다.

## Considered Options

- **`person_roles`에 단일 컬럼(`op_committee_seat`)만 추가(Model A)**: 초기 변경량은 작으나 향후 대의원대회·교섭위원회·노사협의회 등 복수 기관 관리 시 컬럼이 계속 증가하고 DB 제약만으로 1인 1좌석을 보장하기 어렵다.
- **Git 비식별 JSON 매니페스트(`data/public/`) 경유 동기화**: 공개 저장소 CI 검증에는 적합하나 내부 의결 구조의 변경 이력이 공개 저장소에 남고 2단계 반영이 필요하다.
- **로컬 `union.db` 폐기 후 클라우드 단일 DB 통합**: 동기화는 사라지나 조합원 연락처·생년월일 등 민감 PII가 클라우드 DB에 상주하게 되어 [ADR-0001](./0001-static-local-first-cloud-ready.md)·[ADR-0008](./0008-committee-deliberation-serverless-boundary.md)의 보안 경계가 훼손된다.

## Consequences

- `organ_memberships`에 부분 유니크 인덱스(`WHERE valid_to IS NULL AND ended_on IS NULL`)를 두어 `(organ_code, person_id)` 당 활성 좌석을 1개로 제한함으로써 겸직자 1인 1표를 DB 수준에서 보장한다.
- `apps/committee`는 **Split-Ownership Upsert** 원칙을 따른다: `role_title`, `display_name`, `unit_code`, `seat_type`, `is_active`, `sort_order`는 `union.db`가 소유하고, `pin_hash`, `pin_salt`, `failed_attempts`, `locked_until`은 `apps/committee`가 소유한다. 퇴임·제외 위원은 삭제(`DELETE`)하지 않고 `is_active = 0`으로 소프트 비활성화하여 과거 안건·표결·감사 로그 외래키를 보존한다.
- `apps/committee` 웹 설정에서의 수동 위원 추가(`add_member`)·활성화 전환(`set_active`)은 `403 Forbidden`으로 차단하여 Single-Writer 불변식을 지킨다(PIN 변경/초기화만 허용).
- 배석자(`observer`)는 `apps/committee`에서 PIN 로그인·열람·댓글·본인 PIN 변경만 허용되고, 표결 정족수(`quorum_total`), 미투표 목록(`unvotedMembers`), 안건 기안·편집·첨부·표결 제어·설정 변경에서는 서버 API(`403`)와 UI 양쪽에서 배제된다.
- 동기화 페이로드에는 전화번호·생년월일·이메일 등 연락처 PII가 0바이트 포함되며, 기본값은 `displayName: null`(직책·정식 조직단위 코드·`person_id`만 전송)이다.
