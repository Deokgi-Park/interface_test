import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { ApiRequestError, callApi } from '../src/api-client.mjs';
import { createInterfaceTestServer } from '../src/server.mjs';

let server;
let baseUrl;

before(async () => {
  server = createServer((request, response) => {
    if (request.url.startsWith('/error')) {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ message: 'bad request' }));
      return;
    }

    let rawBody = '';
    request.on('data', (chunk) => { rawBody += chunk; });
    request.on('end', () => {
      const contentType = request.headers['content-type'] ?? '';
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        method: request.method,
        url: request.url,
        authorization: request.headers.authorization,
        contentType,
        body: rawBody ? (contentType.includes('application/json') ? JSON.parse(rawBody) : rawBody) : null,
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('GET 쿼리와 JSON 응답을 처리한다', async () => {
  const result = await callApi({ endpoint: `${baseUrl}/items`, query: { page: 2, tag: ['a', 'b'] } });
  assert.equal(result.status, 200);
  assert.equal(result.data.url, '/items?page=2&tag=a&tag=b');
});

test('POST 객체를 JSON으로 보내고 헤더를 전달한다', async () => {
  const result = await callApi({
    endpoint: `${baseUrl}/items`,
    method: 'POST',
    headers: { Authorization: 'Bearer test-token' },
    body: { name: '연동 테스트' },
  });
  assert.deepEqual(result.data.body, { name: '연동 테스트' });
  assert.equal(result.data.authorization, 'Bearer test-token');
});

test('XML과 HTML 문자열 본문을 지정한 Content-Type으로 전송한다', async () => {
  const xml = await callApi({
    endpoint: `${baseUrl}/xml`, method: 'POST',
    headers: { 'Content-Type': 'application/xml; charset=utf-8' }, body: '<document><id>1</id></document>',
  });
  assert.match(xml.data.contentType, /^application\/xml/);
  assert.equal(xml.data.body, '<document><id>1</id></document>');

  const html = await callApi({
    endpoint: `${baseUrl}/html`, method: 'POST',
    headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: '<h1>test</h1>',
  });
  assert.match(html.data.contentType, /^text\/html/);
  assert.equal(html.data.body, '<h1>test</h1>');
});

test('HTTP 오류에 응답 상세를 포함한다', async () => {
  await assert.rejects(
    callApi({ endpoint: `${baseUrl}/error` }),
    (error) => error instanceof ApiRequestError && error.response.status === 400,
  );
});

test('필수값 누락을 경고하면서 API는 호출한다', async () => {
  const result = await callApi({
    endpoint: `${baseUrl}/items`, headers: {}, query: {}, body: { employee: {} },
    required: { headers: ['X-Partner-Key'], query: ['company'], bodyPaths: ['employee.id'] },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.validationWarnings, ['Header: X-Partner-Key', 'Query: company', 'Body: employee.id']);
});

test('Text와 File을 multipart/form-data로 전송한다', async () => {
  const result = await callApi({
    endpoint: `${baseUrl}/multipart`, method: 'POST',
    multipart: {
      fields: [{ name: 'CMD', value: 'draftDoc' }],
      files: [{ name: 'hoxfile', filename: 'draft.xml', contentType: 'application/xml', base64: Buffer.from('<hox/>').toString('base64') }],
    },
  });
  assert.match(result.data.contentType, /^multipart\/form-data; boundary=/);
  assert.match(result.data.body, /name="CMD"/);
  assert.match(result.data.body, /name="hoxfile"; filename="draft.xml"/);
  assert.match(result.data.body, /<hox\/>/);
});

test('UI 서버가 화면과 API 프록시를 제공한다', async () => {
  const uiServer = createInterfaceTestServer({ dbPath: ':memory:' });
  await new Promise((resolve) => uiServer.listen(0, '127.0.0.1', resolve));
  const uiUrl = `http://127.0.0.1:${uiServer.address().port}`;
  try {
    const page = await fetch(uiUrl);
    const html = await page.text();
    assert.match(html, /API Interface Lab/);
    assert.match(html, /Header preset/);
    assert.doesNotMatch(html, /localStorage/);
    assert.match(html, /저장된 인터페이스 선택/);
    const createdResponse = await fetch(`${uiUrl}/api/endpoints`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '로컬 상태', endpoint: `${baseUrl}/health`, method: 'POST', description: '테스트',
        settings: {
          requestType: 'multipart',
          headers: [{ name: 'X-Partner-Key', value: 'test-key', description: '파트너 인증키', required: true }],
          query: [{ name: 'company', value: '5000', description: '회사 코드', required: true }],
          body: '{"employee":{"id":"E100"}}', bodyRequiredPaths: ['employee.id'],
          bodyPathDefinitions: [{ name: 'employee.id', description: '사번' }],
          formFields: [{ name: 'hoxfile', type: 'file', description: '자동기안 HOX XML', required: true }, { name: 'CMD', type: 'text', value: 'draftDoc', description: '호출 명령', required: true }],
        },
      }),
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    const endpoints = await (await fetch(`${uiUrl}/api/endpoints`)).json();
    assert.equal(endpoints.length, 1);
    assert.equal(endpoints[0].name, '로컬 상태');
    assert.equal(endpoints[0].settings.headers[0].required, true);
    assert.equal(endpoints[0].settings.headers[0].description, '파트너 인증키');
    assert.equal(endpoints[0].settings.formFields[0].type, 'file');
    assert.equal(endpoints[0].settings.formFields[0].description, '자동기안 HOX XML');
    const updated = await (await fetch(`${uiUrl}/api/endpoints/${created.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...created, name: '수정된 상태', settings: { ...created.settings, requestType: 'xml', rawSource: 'text', rawBody: '<document />' } }),
    })).json();
    assert.equal(updated.name, '수정된 상태');
    assert.equal(updated.settings.requestType, 'xml');
    assert.equal(updated.settings.rawBody, '<document />');
    const pdfResponse = await fetch(`${uiUrl}/api/endpoints/${created.id}/pdf`);
    assert.equal(pdfResponse.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await pdfResponse.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    const response = await fetch(`${uiUrl}/api/request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpointId: created.id, endpoint: `${baseUrl}/from-ui`, headers: { Authorization: 'Bearer history-secret' }, query: { source: 'ui' } }),
    });
    const result = await response.json();
    assert.equal(result.data.url, '/from-ui?source=ui');
    const inboundResponse = await fetch(`${uiUrl}/receive/${created.id}?event=callback`, {
      method: 'POST', headers: { 'content-type': 'application/xml', 'x-partner-key': 'inbound-secret' },
      body: '<callback><status>approved</status></callback>',
    });
    assert.equal(inboundResponse.status, 200);
    assert.equal((await inboundResponse.json()).received, true);
    const history = await (await fetch(`${uiUrl}/api/endpoints/${created.id}/history`)).json();
    assert.equal(history.length, 2);
    assert.deepEqual(new Set(history.map((row) => row.direction)), new Set(['inbound', 'outbound']));
    const outbound = history.find((row) => row.direction === 'outbound');
    const outboundDetail = await (await fetch(`${uiUrl}/api/history/${outbound.id}`)).json();
    assert.equal(outboundDetail.request.headers.Authorization, 'Bearer history-secret');
    assert.equal(outboundDetail.response.status, 200);
    const inbound = history.find((row) => row.direction === 'inbound');
    const inboundDetail = await (await fetch(`${uiUrl}/api/history/${inbound.id}`)).json();
    assert.equal(inboundDetail.request.headers['x-partner-key'], 'inbound-secret');
    assert.equal(inboundDetail.request.body.text, '<callback><status>approved</status></callback>');
    assert.equal(inboundDetail.request.body.base64, Buffer.from('<callback><status>approved</status></callback>').toString('base64'));
    const deleted = await fetch(`${uiUrl}/api/endpoints/${created.id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
  } finally {
    await new Promise((resolve) => uiServer.close(resolve));
  }
});
