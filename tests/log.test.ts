import test from 'node:test';
import assert from 'node:assert/strict';
import { logError, redactForLog } from '../lib/server/log.ts';

test('log messages drop emails and long numbers and are truncated', () => {
  assert.equal(redactForLog('failed for pat@example.com dob 19800101 card 4111111111111111'), 'failed for [email] dob [n] card [n]');
  assert.equal(redactForLog('x'.repeat(1000)).length, 300);
});

test('errors are logged as one JSON line with scope and name only', () => {
  const lines: string[] = [], original = console.error;
  console.error = (line: string) => { lines.push(line); };
  try { logError('demo.post', new TypeError('bad value for jo@example.com')); logError('x', 'plain string'); } finally { console.error = original; }
  assert.deepEqual(JSON.parse(lines[0]), { level: 'error', scope: 'demo.post', name: 'TypeError', message: 'bad value for [email]' });
  assert.equal(JSON.parse(lines[1]).message, 'plain string');
});
