import test from 'node:test';
import assert from 'node:assert/strict';
import { readBrowserJson, MAX_REQUEST_BYTES } from '../lib/request-boundary.ts';

const url = 'https://demo.example/api/demo';
function streamed(body: ReadableStream<Uint8Array>) {
  return new Request(url, { method: 'POST', headers: { origin: 'https://demo.example', 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
}
function request(body = '{}', headers: Record<string, string> = {}) {
  return new Request(url, { method: 'POST', headers: { origin: 'https://demo.example', 'content-type': 'application/json', ...headers }, body });
}
test('accepts same-origin JSON with a charset and an exact byte limit', async () => {
  const body = JSON.stringify({ text: 'x'.repeat(MAX_REQUEST_BYTES - 11) });
  assert.equal(new TextEncoder().encode(body).byteLength, MAX_REQUEST_BYTES);
  assert.ok(await readBrowserJson(request(body, { 'content-type': 'application/json; charset=utf-8', 'sec-fetch-site': 'same-origin' })));
});
test('rejects missing, opaque, sibling and cross-site origins', async () => {
  for (const origin of ['', 'null', 'https://sibling.example', 'http://demo.example']) {
    await assert.rejects(readBrowserJson(request('{}', { origin })), { status: 403 });
  }
  await assert.rejects(readBrowserJson(request('{}', { 'sec-fetch-site': 'cross-site' })), { status: 403 });
});
test('rejects lookalike MIME types, malformed JSON and non-object envelopes', async () => {
  for (const type of ['text/plain', 'application/json-evil', 'text/application/json']) {
    await assert.rejects(readBrowserJson(request('{}', { 'content-type': type })), { status: 415 });
  }
  for (const body of ['', '{', 'null', '[]', '1', 'true']) {
    await assert.rejects(readBrowserJson(request(body)), { status: 400 });
  }
});
test('limits UTF-8 bytes even with a missing or misleading length header', async () => {
  for (const headers of [{}, { 'content-length': '1' }] as Record<string, string>[]) {
    await assert.rejects(readBrowserJson(request(JSON.stringify({ text: 'é'.repeat(21_000) }), headers)), { status: 413 });
  }
  await assert.rejects(readBrowserJson(request('{}', { 'content-length': '40001' })), { status: 413 });
});
test('stops reading and cancels an oversized stream', async () => {
  let reads = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { reads++; controller.enqueue(new Uint8Array(20_001)); },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const input = new Request(url, { method: 'POST', headers: { origin: 'https://demo.example', 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
  await assert.rejects(readBrowserJson(input), { status: 413 });
  assert.equal(reads, 2);
  assert.equal(cancelled, true);
});
test('stalled upload times out and cancels even if cancellation never settles', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
    cancel() { cancelled = true; return new Promise(() => {}); },
  });
  await assert.rejects(readBrowserJson(streamed(body), 20), { status: 408 });
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});
test('accepts a multibyte character split across chunks and rejects broken UTF-8', async () => {
  const bytes = new TextEncoder().encode('{"text":"é"}');
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  } });
  assert.deepEqual(await readBrowserJson(streamed(body)), { text: 'é' });
  const invalid = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(Uint8Array.of(0xff)); controller.close();
  } });
  await assert.rejects(readBrowserJson(streamed(invalid)), { status: 400 });
});
