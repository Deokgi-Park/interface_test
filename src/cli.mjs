import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { callApi, ApiRequestError } from './api-client.mjs';

function usage() {
  return `사용법:
  node src/cli.mjs --config config.example.json
  node src/cli.mjs --url https://example.com/api --method GET

옵션:
  --config <파일>       JSON 요청 설정 파일
  --url <URL>           호출할 API 엔드포인트
  --method <메서드>     GET, POST, PUT, PATCH, DELETE 등
  --header <이름:값>    요청 헤더(여러 번 지정 가능)
  --query <이름=값>     쿼리 파라미터(여러 번 지정 가능)
  --body <JSON>         JSON 요청 본문
  --timeout <ms>        제한 시간(기본 10000)
  --allow-http-error    4xx/5xx 응답도 정상 결과로 출력
  --help                도움말`;
}

function takeValue(args, index, option) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${option} 값이 필요합니다.`);
  return value;
}

function parsePair(value, separator, option) {
  const index = value.indexOf(separator);
  if (index <= 0) throw new Error(`${option} 형식이 올바르지 않습니다: ${value}`);
  return [value.slice(0, index).trim(), value.slice(index + 1).trim()];
}

async function parseArguments(args) {
  let options = {};
  const cli = { headers: {}, query: {} };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help') return { help: true };
    if (arg === '--allow-http-error') {
      cli.rejectOnHttpError = false;
      continue;
    }
    const value = takeValue(args, i, arg);
    i += 1;
    if (arg === '--config') {
      const file = resolve(value);
      options = JSON.parse(await readFile(file, 'utf8'));
    } else if (arg === '--url') cli.endpoint = value;
    else if (arg === '--method') cli.method = value;
    else if (arg === '--body') cli.body = JSON.parse(value);
    else if (arg === '--timeout') cli.timeoutMs = Number(value);
    else if (arg === '--header') {
      const [name, headerValue] = parsePair(value, ':', '--header');
      cli.headers[name] = headerValue;
    } else if (arg === '--query') {
      const [name, queryValue] = parsePair(value, '=', '--query');
      cli.query[name] = queryValue;
    } else throw new Error(`지원하지 않는 옵션입니다: ${arg}`);
  }

  return {
    ...options,
    ...cli,
    headers: { ...(options.headers ?? {}), ...cli.headers },
    query: { ...(options.query ?? {}), ...cli.query },
  };
}

try {
  const options = await parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
  } else {
    const response = await callApi(options);
    console.log(JSON.stringify(response, null, 2));
  }
} catch (error) {
  const output = {
    ok: false,
    error: error.message,
    ...(error instanceof ApiRequestError && error.response ? { response: error.response } : {}),
  };
  console.error(JSON.stringify(output, null, 2));
  process.exitCode = 1;
}
