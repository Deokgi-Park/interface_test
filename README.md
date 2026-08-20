# API 연동 테스트 모듈

데이터베이스 구조는 [테이블 정의서](docs/database-table-definition.md)를 참고하세요.

외부 패키지 설치 없이 Node.js 18 이상에서 API 엔드포인트를 호출하고 응답 상태, 헤더, 본문, 소요 시간을 JSON으로 출력합니다.

## 실행

```powershell
cd interface_test
node src/server.mjs
```

브라우저에서 `http://127.0.0.1:4300`을 열면 URL, HTTP 메서드, 쿼리, 헤더, JSON 본문과 타임아웃을 입력해 호출할 수 있습니다.

헤더 탭에서는 JSON, Bearer Token, Form URL Encoded, XML 프리셋을 적용할 수 있습니다. Header와 Query의 각 항목은 필수 여부를 지정할 수 있으며, JSON Body는 `employee.id`와 같은 경로를 필수값으로 지정할 수 있습니다. 필수값이 누락되어도 API는 항상 호출하며, 누락 항목은 응답의 `validationWarnings`와 화면 경고 배지로 안내합니다.

화면 상단의 인터페이스 관리 영역에서는 이름, URL, HTTP 메서드, 설명, Header, Query, JSON Body, 필수값 정의를 SQLite에 저장하고 다시 불러오거나 수정·삭제할 수 있습니다. 데이터베이스는 `data/interface-test.db`에 자동 생성됩니다. 브라우저 로컬 저장소는 사용하지 않습니다. 실제 운영 비밀키 대신 상대 업체와 합의한 테스트 값을 저장하세요.

저장된 인터페이스로 호출하면 요청과 응답이 SQLite 요청 이력에 자동 기록됩니다. **History**에서 최근 100건의 호출 시각, HTTP 상태, 소요 시간과 상세 요청·응답을 열람할 수 있습니다. 순수 테스트 모듈의 재현성을 위해 파일 base64 본문, Authorization, API 키, 쿠키를 포함한 요청·응답 원문을 그대로 저장합니다.

저장된 인터페이스는 `http://127.0.0.1:4300/receive/{인터페이스ID}` 형식의 수신 테스트 URL도 제공합니다. 외부 시스템이 이 URL을 호출하면 HTTP Method, Header, Query, Content-Type, Body 원문과 base64를 `INBOUND` 이력으로 저장하고 수신 확인 JSON을 반환합니다. 기존 외부 API 호출 기록은 `OUTBOUND`로 표시됩니다.

요청 형식에서 **Multipart Form**을 선택하면 Text 및 File 필드를 추가할 수 있습니다. Text 값과 File 필드명/필수 여부는 SQLite에 저장되지만 로컬 파일 내용은 저장하지 않으므로, File은 호출할 때마다 선택해야 합니다. `Content-Type`과 multipart boundary는 자동 생성됩니다.

요청 형식에서 **XML** 또는 **HTML**을 선택하면 본문을 직접 입력하거나 `.xml`, `.html`, `.htm` 파일에서 읽어 전송할 수 있습니다. 직접 입력한 본문은 SQLite에 저장되며 선택한 파일 내용은 저장되지 않습니다. `Content-Type`은 각각 `application/xml; charset=utf-8`, `text/html; charset=utf-8`로 자동 설정됩니다.

저장된 인터페이스를 선택하고 **PDF**를 누르면 상대 연동업체에 전달할 수 있는 인터페이스 정의서를 내려받습니다. PDF 생성에는 Python 3와 `reportlab`이 필요하며 실행 Python은 `PDF_PYTHON` 환경변수로 변경할 수 있습니다.

자동 테스트는 `node --test`로 실행합니다.

## CLI 실행

CLI에서 직접 지정할 수도 있습니다.

```powershell
node src/cli.mjs --url "https://example.com/api/users" --method GET --query "page=1" --header "Authorization:Bearer YOUR_TOKEN"
```

POST 예시:

```powershell
node src/cli.mjs --url "https://example.com/api/users" --method POST --header "Authorization:Bearer YOUR_TOKEN" --body '{"name":"홍길동"}'
```

코드에서 사용할 때는 `callApi`를 import합니다.

```javascript
import { callApi } from './src/api-client.mjs';

const response = await callApi({
  endpoint: 'https://example.com/api/users',
  method: 'GET',
  query: { page: 1 },
  headers: { Authorization: 'Bearer YOUR_TOKEN' },
  timeoutMs: 10_000,
});

console.log(response.data);
```

토큰이나 비밀번호가 포함된 실제 설정 파일은 저장소에 커밋하지 마세요.
