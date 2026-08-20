import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

function validate(input = {}) {
  const name = String(input.name ?? '').trim();
  const endpoint = String(input.endpoint ?? '').trim();
  const method = String(input.method ?? 'GET').trim().toUpperCase();
  const description = String(input.description ?? '').trim();
  if (!name) throw new Error('연동 URL 이름은 필수입니다.');
  if (name.length > 100) throw new Error('이름은 100자 이하여야 합니다.');
  try {
    const parsed = new URL(endpoint);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
  } catch {
    throw new Error('HTTP 또는 HTTPS 형식의 올바른 URL을 입력하세요.');
  }
  if (!METHODS.has(method)) throw new Error(`지원하지 않는 HTTP 메서드입니다: ${method}`);
  if (description.length > 500) throw new Error('설명은 500자 이하여야 합니다.');
  const settings = input.settings ?? {};
  const cleanRows = (rows) => (Array.isArray(rows) ? rows : []).map((row) => ({
    name: String(row.name ?? '').trim(), value: String(row.value ?? ''), description: String(row.description ?? '').trim(), required: Boolean(row.required),
  })).filter((row) => row.name);
  return {
    name, endpoint, method, description,
    settings: {
      requestType: ['json', 'xml', 'html', 'multipart'].includes(settings.requestType) ? settings.requestType : 'json',
      rawSource: settings.rawSource === 'file' ? 'file' : 'text',
      headers: cleanRows(settings.headers),
      query: cleanRows(settings.query),
      body: String(settings.body ?? ''),
      rawBody: String(settings.rawBody ?? ''),
      formFields: (Array.isArray(settings.formFields) ? settings.formFields : []).map((row) => ({
        name: String(row.name ?? '').trim(),
        value: row.type === 'file' ? '' : String(row.value ?? ''),
        type: row.type === 'file' ? 'file' : 'text',
        description: String(row.description ?? '').trim(),
        required: Boolean(row.required),
      })).filter((row) => row.name),
      bodyPathDefinitions: (Array.isArray(settings.bodyPathDefinitions) ? settings.bodyPathDefinitions : []).map((row) => ({
        name: String(row.name ?? '').trim(), description: String(row.description ?? '').trim(),
      })).filter((row) => row.name),
      bodyRequiredPaths: [...new Set((Array.isArray(settings.bodyRequiredPaths) ? settings.bodyRequiredPaths : [])
        .map((value) => String(value).trim()).filter(Boolean))],
    },
  };
}

export function createEndpointStore(dbPath) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS integration_endpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'GET',
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS integration_endpoints_name_uq
      ON integration_endpoints(name COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS request_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint_id INTEGER NOT NULL,
      requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      method TEXT NOT NULL,
      url TEXT NOT NULL,
      status INTEGER,
      ok INTEGER NOT NULL DEFAULT 0,
      duration_ms REAL,
      request_json TEXT NOT NULL,
      response_json TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'outbound',
      FOREIGN KEY(endpoint_id) REFERENCES integration_endpoints(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS request_history_endpoint_idx ON request_history(endpoint_id, id DESC);
  `);

  try { db.exec("ALTER TABLE integration_endpoints ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}'"); } catch (error) {
    if (!String(error.message).includes('duplicate column name')) throw error;
  }
  try { db.exec("ALTER TABLE request_history ADD COLUMN direction TEXT NOT NULL DEFAULT 'outbound'"); } catch (error) {
    if (!String(error.message).includes('duplicate column name')) throw error;
  }

  const selectColumns = 'id, name, endpoint, method, description, settings_json AS settingsJson, created_at AS createdAt, updated_at AS updatedAt';
  const hydrate = (row) => {
    if (!row) return null;
    const { settingsJson, ...item } = row;
    try { item.settings = JSON.parse(settingsJson || '{}'); } catch { item.settings = {}; }
    return item;
  };
  const get = (id) => hydrate(db.prepare(`SELECT ${selectColumns} FROM integration_endpoints WHERE id = ?`).get(id));
  const hydrateHistory = (row) => {
    if (!row) return null;
    const { requestJson, responseJson, ...item } = row;
    try { item.request = JSON.parse(requestJson); } catch { item.request = {}; }
    try { item.response = JSON.parse(responseJson); } catch { item.response = {}; }
    item.ok = Boolean(item.ok);
    return item;
  };

  return {
    list: () => db.prepare(`SELECT ${selectColumns} FROM integration_endpoints ORDER BY name COLLATE NOCASE`).all().map(hydrate),
    get,
    findByEndpoint(endpoint, method) {
      return hydrate(db.prepare(`SELECT ${selectColumns} FROM integration_endpoints WHERE endpoint = ? AND method = ? ORDER BY id LIMIT 1`)
        .get(String(endpoint ?? ''), String(method ?? 'GET').toUpperCase()));
    },
    create(input) {
      const item = validate(input);
      const result = db.prepare('INSERT INTO integration_endpoints (name, endpoint, method, description, settings_json) VALUES (?, ?, ?, ?, ?)')
        .run(item.name, item.endpoint, item.method, item.description, JSON.stringify(item.settings));
      return get(Number(result.lastInsertRowid));
    },
    update(id, input) {
      const item = validate(input);
      const result = db.prepare(`UPDATE integration_endpoints SET name = ?, endpoint = ?, method = ?, description = ?, settings_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(item.name, item.endpoint, item.method, item.description, JSON.stringify(item.settings), id);
      return result.changes ? get(id) : null;
    },
    remove(id) {
      db.prepare('DELETE FROM request_history WHERE endpoint_id = ?').run(id);
      return db.prepare('DELETE FROM integration_endpoints WHERE id = ?').run(id).changes > 0;
    },
    addHistory(endpointId, requestData, responseData, direction = 'outbound') {
      if (!get(endpointId)) return null;
      const result = db.prepare(`INSERT INTO request_history (endpoint_id, method, url, status, ok, duration_ms, request_json, response_json, direction)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        endpointId, String(requestData.method ?? 'GET'), String(requestData.endpoint ?? ''),
        Number.isFinite(responseData.status) ? responseData.status : null, responseData.ok ? 1 : 0,
        Number.isFinite(responseData.durationMs) ? responseData.durationMs : null,
        JSON.stringify(requestData), JSON.stringify(responseData), direction === 'inbound' ? 'inbound' : 'outbound',
      );
      db.prepare(`DELETE FROM request_history WHERE endpoint_id = ? AND id NOT IN
        (SELECT id FROM request_history WHERE endpoint_id = ? ORDER BY id DESC LIMIT 100)`).run(endpointId, endpointId);
      return Number(result.lastInsertRowid);
    },
    listHistory(endpointId) {
      return db.prepare(`SELECT id, endpoint_id AS endpointId, requested_at AS requestedAt, method, url, status, ok, duration_ms AS durationMs, direction
        FROM request_history WHERE endpoint_id = ? ORDER BY id DESC LIMIT 100`).all(endpointId).map((row) => ({ ...row, ok: Boolean(row.ok) }));
    },
    getHistory(id) {
      return hydrateHistory(db.prepare(`SELECT id, endpoint_id AS endpointId, requested_at AS requestedAt, method, url, status, ok,
        duration_ms AS durationMs, direction, request_json AS requestJson, response_json AS responseJson FROM request_history WHERE id = ?`).get(id));
    },
    close: () => db.close(),
  };
}
