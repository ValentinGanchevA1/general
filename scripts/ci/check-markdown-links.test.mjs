import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLinks, headingIds, visibleLines } from './check-markdown-links.mjs';

test('relative paths, encoded filenames, directory, duplicates and explicit anchors', () => {
  const docs = new Map([
    ['README.md', '[file](docs/A%20B.md#hello-world-1)\n[dir](docs/)\n[local](#intro)\n# Intro\n[explicit](docs/A%20B.md#custom)'],
    ['docs/A B.md', '# Hello world\n## Hello world\n<a id="custom"></a>'],
  ]);
  const result = checkLinks(new Set(docs.keys()), docs);
  assert.equal(result.checked, 4);
  assert.equal(result.anchors, 3);
  assert.deepEqual(result.errors, []);
});
test('missing files and anchors fail; external links are inventory only', () => {
  const docs = new Map([['README.md', '# Present\n[a](missing.md)\n[b](#absent)\n[c](../escape.md)\n[d](https://example.com)\n[e](#present)']]);
  const result = checkLinks(new Set(docs.keys()), docs);
  assert.equal(result.errors.length, 3);
  assert.deepEqual(result.external, ['https://example.com']);
});
test('fences, comments, inline examples, reference definitions and Setext headings', () => {
  const content = 'Title\n=====\n~~~md\n[x](missing)\n~~~~\n<!-- [x](missing) -->\n' +
    String.fromCharCode(96) + '[x](missing)' + String.fromCharCode(96) +
    '\n[ref]: #title\n[link](#title)';
  const docs = new Map([['README.md', content]]);
  assert.ok(headingIds(visibleLines(content)).has('title'));
  const result = checkLinks(new Set(docs.keys()), docs);
  assert.equal(result.checked, 2);
  assert.deepEqual(result.errors, []);
});
test('bad encoding is reported, not thrown', () => {
  const docs = new Map([['README.md', '[bad](%ZZ.md)']]);
  assert.equal(checkLinks(new Set(docs.keys()), docs).errors[0].reason, 'invalid URL encoding');
});
