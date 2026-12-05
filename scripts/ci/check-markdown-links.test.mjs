import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLinks, headingIds, headingSlug, visibleLines, destinations, readIndexEntries, readStagedDocuments } from './check-markdown-links.mjs';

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

test('external inventory preserves explicit UTF-16 lexical ordering and deduplicates', () => {
  const docs = new Map([['README.md', '[z](https://example.com/z)\n[A](https://example.com/A)\n[a](https://example.com/a)\n[z](https://example.com/z)']]);
  assert.deepEqual(checkLinks(new Set(docs.keys()), docs).external,
    ['https://example.com/A', 'https://example.com/a', 'https://example.com/z']);
});
test('long malformed lines terminate without hiding subsequent valid links', { timeout: 5000 }, () => {
  const lines = visibleLines('['.repeat(100_000) + '\n' + '<'.repeat(100_000) + '\n# ' + ' '.repeat(100_000) + 'Title\n[ok](README.md#title)');
  assert.ok(headingIds(lines).has('title'));
  assert.deepEqual(destinations(lines), [{ line: 4, target: 'README.md#title' }]);
  assert.equal(headingSlug('['.repeat(100_000)), '');
});
test('reference and inline destinations, quoted titles and code examples', () => {
  const ticks = String.fromCharCode(96);
  const lines = ['[ref]: <docs/A B.md>', '[a](docs/A.md "title") [b](#here)', ticks + '[bad](absent)' + ticks, '[' + ticks + 'label' + ticks + '](README.md)'];
  assert.deepEqual(destinations(lines).map(x => x.target), ['docs/A B.md', 'docs/A.md', '#here', 'README.md']);
});
test('explicit anchors require the actual attribute name', () => {
  const ids = headingIds(visibleLines('<a data-id="not-an-anchor" id="real"></a>\n<h2 name="named">title</h2>'));
  assert.ok(!ids.has('not-an-anchor'));
  assert.ok(ids.has('real'));
  assert.ok(ids.has('named'));
});
test('duplicate heading runs maintain unique anchors', () => {
  const ids = headingIds(Array.from({ length: 10_000 }, () => '# Same'));
  assert.equal(ids.size, 10_000);
  assert.ok(ids.has('same-9999'));
});

test('ATX closing markers preserve the heading anchor and its duplicate suffix', () => {
  const docs = new Map([
    ['README.md', '## Heading ##\n## Heading\t###   \n[one](#heading) [two](#heading-1)'],
  ]);
  assert.deepEqual(checkLinks(new Set(docs.keys()), docs).errors, []);
  assert.deepEqual([...headingIds(visibleLines('## ##\n## C#\n## Text###'))], ['c', 'text']);
});
