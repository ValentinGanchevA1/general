import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLinks, headingIds, headingSlug, visibleLines, readIndexEntries, readStagedDocuments } from './check-markdown-links.mjs';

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

test('heading IDs preserve literal underscores and separate explicit anchors', () => {
  const ids = headingIds(visibleLines('# foo_bar\n# _Hello_\n<a id="repeat"></a>\n# Repeat\n# Repeat'));
  assert.ok(ids.has('foo_bar'));
  assert.ok(ids.has('hello'));
  assert.ok(ids.has('repeat'));
  assert.ok(ids.has('repeat-1'));
  assert.ok(!ids.has('repeat-2'));
});
test('index reader rejects Markdown symlinks and conflicted entries', () => {
  const sha = 'a'.repeat(40);
  assert.deepEqual([...readIndexEntries('100644 ' + sha + ' 0\tREADME.md\0' +
    '120000 ' + sha + ' 0\tlink.txt\0')], [['README.md', sha]]);
  assert.throws(() => readIndexEntries('120000 ' + sha + ' 0\tunsafe.md\0'), /Non-regular Markdown/);
  assert.throws(() => readIndexEntries('100644 ' + sha + ' 2\tREADME.md\0'), /unmerged/);
});

test('heading projection never emits markup, including nested tag fragments', () => {
  assert.equal(headingSlug('Hello <em>world</em>'), 'hello-world');
  assert.equal(headingSlug('literal_name'), 'literal_name');
  for (const value of ['<scr<script>ipt>', '<img src=x onerror=alert(1)>', '<><script>text</script>', 'x &lt;tag&gt;']) {
    assert.match(headingSlug(value), /^[\p{L}\p{N}\p{M}_-]*$/u);
  }
  assert.equal(headingSlug('**Hello**'), 'hello');
});
test('staged reader uses an absolute Git binary and a fixed environment for both commands', () => {
  const sha = 'a'.repeat(40);
  const calls = [];
  const execute = (file, args, options) => {
    calls.push({ file, args, options });
    return calls.length === 1 ? '100644 ' + sha + ' 0\tREADME.md\0' : '# Intro';
  };
  const result = readStagedDocuments(execute);
  assert.equal(result.documents.get('README.md'), '# Intro');
  assert.equal(calls.length, 2);
  for (const { file, options } of calls) {
    assert.equal(file, '/usr/bin/git');
    assert.deepEqual(options.env, {
      PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_NO_REPLACE_OBJECTS: '1',
    });
    assert.equal(options.timeout, 10000);
    assert.ok(!options.shell);
  }
  assert.deepEqual(calls[0].args, ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', 'ls-files', '--stage', '-z']);
  assert.deepEqual(calls[1].args.slice(-3), ['cat-file', 'blob', sha]);
});
test('malformed staged blob IDs never reach cat-file', () => {
  let calls = 0;
  assert.throws(() => readStagedDocuments(() => {
    calls++;
    return '100644 --help 0\tREADME.md\0';
  }), /Unsupported/);
  assert.equal(calls, 1);
});

test('destination refactor preserves counters, ordering, external deduplication and ignored schemes', () => {
  const docs = new Map([
    ['docs/README.md', '# Intro\n[root](/README.md?x=1#root)\n[local](?x=1#intro)\n[bad](#%ZZ)\n[missing](missing.md#x)\n[escape](../../escape.md)\n[anchor](#absent)\n[asset](image.png#ignored)\n[mail](mailto:a@example.test)\n[protocol](//example.test)\n[z](https://z.example)\n[a](https://a.example)\n[z](https://z.example)'],
    ['README.md', '# Root'],
  ]);
  const result = checkLinks(new Set([...docs.keys(), 'docs/image.png']), docs);
  assert.deepEqual(result, {
    documents: 2,
    checked: 6,
    anchors: 3,
    external: ['https://a.example', 'https://z.example'],
    errors: [
      { file: 'docs/README.md', line: 4, target: '#%ZZ', reason: 'invalid URL encoding' },
      { file: 'docs/README.md', line: 5, target: 'missing.md#x', reason: 'missing tracked target' },
      { file: 'docs/README.md', line: 6, target: '../../escape.md', reason: 'missing tracked target' },
      { file: 'docs/README.md', line: 7, target: '#absent', reason: 'missing Markdown heading or explicit anchor' },
    ],
  });
});
