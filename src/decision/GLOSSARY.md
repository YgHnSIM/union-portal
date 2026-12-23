# Decision

우체국물류지원단 물류노동조합 집행부의 쟁점 사안 대응, 규범·협약 연혁 조회, 노사협의회 이행 추적 및 의사결정 브리프 작성을 지원하는 컨텍스트입니다.

## 원본·정본 볼트 계층

**원본 아티팩트 (`raw artifact`)**:
Google Drive `Work` 폴더(`WORK_RAW_ROOT`)에 보관된 읽기 전용 원본 파일(`.pdf`, `.hwp`, `.md`, `.png`, `.jpg`, `.html`, `.txt` 등)입니다. 파일 시스템 수정 시각(`mtime`)은 증분 스캔 캐시 판정에만 사용하며 문서 발행일로 오용하지 않습니다.
_Avoid_: 원본 DB, 캐시 파일

**메타데이터 MD 볼트 (`work-md`)**:
원본 아티팩트를 1 논리 문서 = 1 Markdown + YAML Frontmatter로 정본화한 사람이 편집 가능한 SSOT 볼트(`WORK_MD_ROOT`)입니다. `_cases/*.md`(사안 마스터·후속조치·오탐 억제), `docs/사안/`, `docs/규범/`, `docs/협의-공통/` 3축으로 구성됩니다.
_Avoid_: 임시 변환본, 복제 백업

**수기 보강 확정 (`curated`)**:
집행부가 본문 교정을 마친 `.md` 문서 상태(`reviewStatus: curated`)로, 자동 재변환(`distill`) 시 본문 덮어쓰기 보호 전용으로 한정합니다. 날짜 확정은 `curated`와 분리된 개별 필드(`dateStatus`)로 관리합니다.
_Avoid_: 잠금 파일, 날짜 입력 시 curated 승격

**상시·날짜없음 확정 (`confirmed_undated`)**:
원래 발행일이 없는 포스터·상시 참고자료 등을 집행부가 명시 확정한 날짜 상태(`issuedOn: null`, `datePrecision: undated`, `dateStatus: confirmed_undated`)입니다. 날짜 미확인 대기열에서 제외되며 `distill --force` 및 `rawArtifacts[].sha256` 파일명 변경 승계 시에도 보존됩니다.
_Avoid_: undated 방치

## 온톨로지·의사결정 개념

**쟁점 사안 (`case`)**:
`원청교섭`, `병가차별`, `연차수당`, `임금교섭`, `기간제`처럼 실체적 분쟁·교섭·시정 대응 트랙을 뜻합니다. `회의록`, `성명서`, `피켓`, `노사협의회` 같은 문서 장르는 사안이 아니며 본문·메타데이터로 관련 사안에 다대다 연결합니다.
_Avoid_: 폴더=사건 1:1 매핑

**주장·반박 명제 (`claim`)**:
사측·원청의 주장(`employer_claim`), 노조의 주장(`union_claim`), 이를 정량 수치·호증으로 탄핵하는 노조 반박(`union_rebuttal`), 법원·노동위원회 판정 요지(`adjudication_holding`)를 구분한 논증 단위입니다.
_Avoid_: 메모, 코멘트

**호증 (`evidence`)**:
특정 사안 절차에서 당사자가 제출한 서증(`노 제N호증`, `사 제N-M호증`)으로, 문서 자체(`document`)와 구분되는 사건 내 맥락 역할입니다.
_Avoid_: 첨부파일

**규범 조문 (`norm`)**:
한국 노동법 표준 약칭으로 정규화한 법령(`법률`, `시행령`), `고용노동부 지침·매뉴얼`, `단체협약`(조문 단위), `별도합의·보충협약`, `임금협약`, `취업규칙`, `조합규약`의 위계형 규범 노드입니다.
_Avoid_: 약칭 혼용(노조법/노동조합법 별도 노드)

**선행 판례·결정 (`precedent`)**:
법원 판결·노동위원회 판정·조정조서 노드로, 관계(Edge)마다 논증 극성(`binding_ruling` 당해 확정판정, `supporting` 원용, `distinguishing` 상대 원용 구별·반박)을 부여해 구분합니다.
_Avoid_: 단순 인용 목록

**노사협의회 안건 (`council_item`)**:
분기·임시 노사협의회 회의록 표에서 동적 추출한 개별 안건과 처리 결과(`합의`, `추후 검토·협의`, `현행유지`, `미시행 재상정`, `유관기관·우본 협의`)로, `우정사업본부`·`공생협의체`·`시설관리단` 귀결 항목은 원청 개입 증거로 연결합니다.
_Avoid_: 일반 회의 메모

**고용형태별 처우 시계열**:
연도별 `임금협약`·`별도합의`에서 추출한 `정규직`·`공무직`·`기간제`·`단시간`·`소포위탁` 간 기본연봉·직무수당·식대·명절보로금·가족수당·병가 변화 대조 체계입니다.
_Avoid_: 단일 임금표

**공문 체인 (`REPLIES_TO`)**:
발신 공문(`official_sent`)과 후속 수신 회신(`official_received`) 및 재촉구 공문 간의 인과 연결로, 미회신 경과일 경보의 기준이 됩니다.
_Avoid_: 날짜순 정렬

**후속조치 과제 (`action`)**:
`_cases/*.md`에서 정본 관리하는 실행 과제로, ① 발신 공문 미회신 경과일, ② 임금·연차수당 3년 소멸시효(`근로기준법 제49조`), ③ 공정대표의무 위반 3개월 제척기간(`노동조합법 제29조의4`)의 3종 시간 시계를 추적합니다.
_Avoid_: DB 전용 할일 메모

**3계층 노출 (`VisibilityTier`: 핵심 자료 / 보조 근거 / 참고·단순 언급)**:
기본 화면 과부하를 줄이면서 근거 법령·판례를 보존하기 위한 복합 규칙 분류(`core` 핵심 자료 / `supporting` 보조 근거 / `archive` 참고·단순 언급)입니다.
_Avoid_: regex_mention 단독 필터

**개정·대체됨 (`SUPERSEDES`)**:
동일 처우 슬롯(`employmentGroup`, `termCategory`)에서 시행일(`effectiveOn`)·연도·위계 순서로 후행 협약이 선행 처우 기준을 대체하는 파생 관계입니다. 연쇄 중간 엣지가 억제되면 임의 재연결 없이 양쪽을 `ambiguous` 현행 기준으로 유지합니다.
_Avoid_: 문서 전체 일괄 archive 강등

**이행 공백 충돌 (`CONFLICTS_WITH` / `COMPLIANCE_GAP`)**:
확정 판정·조정조서와 현행 협약 문언 간 미이행 괴리를 `_cases/*.md`의 `manualLinks`로 명시 선언해 사안 현재 기준 영역에 병렬 비교하는 관계입니다.
_Avoid_: 정규식 자동 충돌 추론

**자동 추출 근거 (`derivationTrace`)**:
파생·자동 연결 관계(`SUPERSEDES`, `CONFLICTS_WITH`, `REPLIES_TO`)의 `edge.props.derivationTrace`에 저장하는 규칙 ID, 출처 등급, 일치 신호(`key=value`), 오버라이드 상태(`auto`/`manual`/`suppressed`/`ambiguous`) 메타데이터입니다.
_Avoid_: 별도 메타 노드 오염

**의사결정 브리프**:
사안·안건과 목적(`negotiation` 교섭 대비, `letter` 공문 작성, `hearing` 심문회의, `op_committee` 운영위원회 상정)에 맞춰 근거·반박·조문·판례·정족수를 조립한 마크다운·인쇄용 HTML(`<table>`) 산출물입니다. 내부 기관 코드 `OP_COMMITTEE`는 DB·서비스 경계에서만 사용하고 UI·브리프에는 항상 `운영위원회`로 노출합니다.
_Avoid_: committee(단독 표기), UI/브리프에 OP_COMMITTEE 노출
