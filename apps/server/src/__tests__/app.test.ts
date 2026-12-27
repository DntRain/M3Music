import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../index.js';

test('browser calls stay on the app origin while native clients can omit Origin', async () => {
  const { app, db } = createApp(':memory:');
  try {
    const url = 'http://localhost:3348/api/health';
    assert.equal((await app.request(url)).status, 200);
    const same = await app.request(url, { headers: { Origin: 'http://localhost:3348' } });
    assert.equal(same.status, 200);
    const other = await app.request(url, { headers: { Origin: 'https://example.org' } });
    assert.equal(other.status, 403);
    assert.equal(other.headers.has('access-control-allow-origin'), false);
  } finally {
    db.close();
  }
});
