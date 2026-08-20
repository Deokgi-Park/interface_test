# API Interface Lab 데이터베이스 테이블 정의서

## 1. 개요

| 항목 | 내용 |
|---|---|
| DBMS | SQLite |
| 기본 파일 | `data/interface-test.db` |
| 문자 저장 | UTF-8 기반 `TEXT` |
| 생성 방식 | 서버 시작 시 `CREATE TABLE IF NOT EXISTS`로 자동 생성 |
| 주요 목적 | 인터페이스 설정 관리 및 INBOUND/OUTBOUND 요청·응답 이력 보관 |

## 2. 테이블 관계

```text
integration_endpoints (1)
        │
        └────────────── (N) request_history
                  endpoint_id → integration_endpoints.id
```

## 3. `integration_endpoints`

연동 대상 또는 수신 테스트 인터페이스의 기본 정보와 UI 설정을 저장한다.

| 순번 | 컬럼 | SQLite 타입 | NULL | 기본값 | 키/제약 | 설명 |
|---:|---|---|---|---|---|---|
| 1 | `id` | INTEGER | 허용 | 자동 증가 | PK | 인터페이스 내부 식별자 |
| 2 | `name` | TEXT | 불가 | 없음 | UNIQUE, NOCASE | 인터페이스명. 대소문자를 구분하지 않고 중복 불가 |
| 3 | `endpoint` | TEXT | 불가 | 없음 | - | 외부 호출 대상 URL |
| 4 | `method` | TEXT | 불가 | `'GET'` | - | HTTP Method |
| 5 | `description` | TEXT | 불가 | `''` | - | 인터페이스 설명 |
| 6 | `created_at` | TEXT | 불가 | `CURRENT_TIMESTAMP` | - | 생성 시각. SQLite UTC 형식 |
| 7 | `updated_at` | TEXT | 불가 | `CURRENT_TIMESTAMP` | - | 최종 수정 시각 |
| 8 | `settings_json` | TEXT | 불가 | `'{}'` | JSON 문자열 | Header, Query, Body, Form Data, 필수값 및 항목 설명 |

### `settings_json` 논리 구조

| 속성 | 타입 | 설명 |
|---|---|---|
| `requestType` | string | `json`, `xml`, `html`, `multipart` 중 하나 |
| `rawSource` | string | XML/HTML 입력 방식. `text` 또는 `file` |
| `headers` | array | Header 이름, 테스트 값, 설명, 필수 여부 |
| `query` | array | Query 이름, 테스트 값, 설명, 필수 여부 |
| `body` | string | JSON Body 편집값 |
| `rawBody` | string | 직접 입력한 XML/HTML Body |
| `formFields` | array | Multipart 필드명, 타입, 값, 설명, 필수 여부 |
| `bodyRequiredPaths` | array | 필수 JSON 경로 문자열 목록 |
| `bodyPathDefinitions` | array | 필수 JSON 경로와 설명 목록 |

### 인덱스

| 인덱스 | 컬럼 | UNIQUE | 설명 |
|---|---|---|---|
| `integration_endpoints_name_uq` | `name COLLATE NOCASE` | Y | 인터페이스명 중복 방지 |

## 4. `request_history`

저장된 인터페이스로 외부 API를 호출한 기록과 수신 테스트 URL로 받은 기록을 저장한다.

| 순번 | 컬럼 | SQLite 타입 | NULL | 기본값 | 키/제약 | 설명 |
|---:|---|---|---|---|---|---|
| 1 | `id` | INTEGER | 허용 | 자동 증가 | PK | 요청 이력 식별자 |
| 2 | `endpoint_id` | INTEGER | 불가 | 없음 | FK | `integration_endpoints.id` 참조 |
| 3 | `requested_at` | TEXT | 불가 | `CURRENT_TIMESTAMP` | - | 요청이 처리된 시각 |
| 4 | `method` | TEXT | 불가 | 없음 | - | 요청 HTTP Method |
| 5 | `url` | TEXT | 불가 | 없음 | - | 발신 대상 URL 또는 수신 요청 URL |
| 6 | `status` | INTEGER | 허용 | `NULL` | - | HTTP 상태 코드. 네트워크 오류 등은 NULL 가능 |
| 7 | `ok` | INTEGER | 불가 | `0` | Boolean | 성공이면 1, 실패이면 0 |
| 8 | `duration_ms` | REAL | 허용 | `NULL` | - | 처리 소요 시간(ms) |
| 9 | `request_json` | TEXT | 불가 | 없음 | JSON 문자열 | Header, Query, Body, 파일 base64를 포함한 요청 원문 |
| 10 | `response_json` | TEXT | 불가 | 없음 | JSON 문자열 | Header와 Body를 포함한 응답 원문 |
| 11 | `direction` | TEXT | 불가 | `'outbound'` | 논리 열거형 | `inbound` 또는 `outbound` |

### 방향 값

| 값 | UI 표시 | 설명 |
|---|---|---|
| `inbound` | `INBOUND ←` | `/receive/{인터페이스ID}`가 받은 요청 |
| `outbound` | `OUTBOUND →` | API Interface Lab이 외부 URL로 보낸 요청 |

### 인덱스

| 인덱스 | 컬럼 | UNIQUE | 설명 |
|---|---|---|---|
| `request_history_endpoint_idx` | `endpoint_id`, `id DESC` | N | 인터페이스별 최신 이력 조회 최적화 |

### 외래키

| 자식 컬럼 | 부모 테이블.컬럼 | UPDATE | DELETE |
|---|---|---|---|
| `endpoint_id` | `integration_endpoints.id` | NO ACTION | CASCADE |

애플리케이션은 인터페이스 삭제 시 해당 `endpoint_id`의 이력을 먼저 명시적으로 삭제한다. 따라서 SQLite 연결에서 외래키 강제 옵션이 비활성화된 경우에도 관련 이력이 함께 정리된다.

## 5. 데이터 보관 정책

- 인터페이스별 최근 요청 이력 100건을 유지한다.
- 101번째 기록부터 가장 오래된 이력을 자동 삭제한다.
- 테스트 재현을 위해 인증정보, 쿠키, Body 원문 및 업로드 파일 base64를 마스킹하지 않고 저장한다.
- 대용량 파일을 반복 전송하면 DB 파일 크기가 빠르게 증가할 수 있다.
- DB 파일을 삭제한 뒤 서버를 재시작하면 테이블과 인덱스는 자동 생성되지만 기존 데이터는 복구되지 않는다.

## 6. 수신 테스트 URL

```text
http://127.0.0.1:4300/receive/{integration_endpoints.id}
```

수신 요청은 `request_history.direction = 'inbound'`로 저장되며, 서버가 외부 API를 호출한 기록은 `outbound`로 저장된다.

