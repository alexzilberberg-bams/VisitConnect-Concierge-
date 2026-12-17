import test from 'node:test';
import assert from 'node:assert/strict';
import { brandPalette, readPracticeOptions, validBrandColor, validLogo, whiteTextContrast, MAX_LOGO_CHARS } from '../lib/practice-options.ts';

test('brand colors must keep white button text readable', () => {
  assert.ok(validBrandColor(''));
  assert.ok(validBrandColor('#be123c'));
  assert.ok(validBrandColor('#1d4e89'));
  assert.ok(!validBrandColor('#ffd54f'), 'too light');
  assert.ok(!validBrandColor('red'));
  assert.ok(!validBrandColor('#12345'));
  assert.ok(whiteTextContrast('#000000') > 20);
  assert.equal(readPracticeOptions({ brandColor: ' #1D4E89 ' }).brandColor, '#1d4e89');
  assert.throws(() => readPracticeOptions({ brandColor: '#ffffff' }), /dark enough/);
});

test('the palette darkens for hover and lightens for backgrounds', () => {
  assert.equal(brandPalette(''), null);
  const p = brandPalette('#1d4e89')!;
  assert.equal(p.brand, '#1d4e89');
  assert.ok(whiteTextContrast(p.dark) > whiteTextContrast(p.brand));
  assert.ok(whiteTextContrast(p.soft) < 1.3);
});

test('logos are small PNG, JPEG or WebP data URLs, never SVG or remote links', () => {
  assert.ok(validLogo(''));
  assert.ok(validLogo('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(validLogo('data:image/webp;base64,UklGRg=='));
  assert.ok(!validLogo('data:image/svg+xml;base64,PHN2Zz4='));
  assert.ok(!validLogo('https://example.com/logo.png'));
  assert.ok(!validLogo('data:image/png;base64,' + 'A'.repeat(MAX_LOGO_CHARS)));
  assert.throws(() => readPracticeOptions({ logoDataUrl: 'javascript:alert(1)' }), /PNG, JPEG or WebP/);
});
