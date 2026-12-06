import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLinks, headingIds, headingSlug, destinations, visibleLines, readIndexEntries, readStagedDocuments } from './check-markdown-links.mjs';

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

test('linear scanner retains supported inline labels, titles, references and code examples', () => {
  const tick = String.fromCharCode(96);
  const lines = [
    '[first](a.md "title") [second](<docs/A B.md>)',
    '[reference]: <docs/A B.md> "title"',
    '[' + tick + 'label' + tick + '](#intro)',
    tick + '[ignored](missing)' + tick,
    '[malformed](oops [valid](#intro)',
  ];
  assert.deepEqual(destinations(lines), [
    { line: 1, target: 'a.md' }, { line: 1, target: 'docs/A B.md' },
    { line: 2, target: 'docs/A B.md' }, { line: 3, target: '#intro' },
    { line: 5, target: '#intro' },
  ]);
  assert.equal(headingSlug('A [link](https://example.com) __word__'), 'a-link-word');
  assert.equal(headingSlug(tick + 'foo_bar' + tick), 'foo_bar');
});

test('long malformed delimiter runs terminate without fabricated links or markup IDs', () => {
  const tick = String.fromCharCode(96);
  const inputs = [
    '['.repeat(100_000),
    '<a '.repeat(30_000),
    '_ '.repeat(50_000),
    tick.repeat(100_000),
    '[label](' + '<'.repeat(100_000),
  ];
  for (const input of inputs) {
    assert.deepEqual(destinations([input]), []);
    assert.match(headingSlug(input), /^[\p{L}\p{N}\p{M}_-]*$/u);
  }
  assert.equal(visibleLines(tick.repeat(100_000) + 'js\nhidden\n' + tick.repeat(100_000))[1], '');
});

test('external inventory preserves code-unit ordering and repeat headings are stable', () => {
  const docs = new Map([['README.md', '[z](https://example.com/z) [Z](https://example.com/Z) [a](https://example.com/a)']]);
  assert.deepEqual(checkLinks(new Set(docs.keys()), docs).external,
    ['https://example.com/Z', 'https://example.com/a', 'https://example.com/z']);
  const ids = headingIds(Array.from({ length: 10_000 }, () => '# Repeat'));
  assert.equal(ids.size, 10_000);
  assert.ok(ids.has('repeat-9999'));
});

test('code spans pair complete equal-length runs and skip unmatched delimiters', () => {
  const tick = String.fromCharCode(96);
  const double = tick.repeat(2);
  assert.deepEqual(destinations([
    double + '[ignored](missing)' + tick + 'x' + double + ' [kept](#intro)',
    '[' + double + 'label' + tick + 'x' + double + '](#intro)',
    tick + 'unmatched [kept](#intro)',
  ]), [{ line: 1, target: '#intro' }, { line: 2, target: '#intro' }, { line: 3, target: '#intro' }]);
  assert.ok(headingIds(['# Repeat', '# Repeat-1', '# Repeat']).has('repeat-2'));
});

test('malformed targets and titles cannot consume a later supported link', () => {
  const lines = [
    '[bad](target "unclosed [valid](#intro)',
    '[bad](<unclosed [valid](#intro)',
    '[bad](<text [valid](#intro)> not-a-title [also](#intro)',
  ];
  assert.deepEqual(destinations(lines), [
    { line: 1, target: '#intro' }, { line: 2, target: '#intro' },
    { line: 3, target: '#intro' }, { line: 3, target: '#intro' },
  ]);
  const docs = new Map([['README.md', '# Intro\n[bad](target "unclosed [missing](#absent)']]);
  assert.equal(checkLinks(new Set(docs.keys()), docs).errors[0].reason, 'missing Markdown heading or explicit anchor');
});

test('indexed recovery has a deterministic linear work bound on repeated malformed candidates', () => {
  for (const repetitions of [100, 200, 400, 800, 1600, 3200]) {
    const line = '[x]('.repeat(repetitions);
    const metrics = { indexedCharacters: 0, candidates: 0 };
    assert.deepEqual(destinations([line], metrics), []);
    assert.equal(metrics.indexedCharacters, line.length);
    assert.equal(metrics.candidates, repetitions);
    assert.ok(metrics.indexedCharacters + metrics.candidates <= 2 * line.length);
  }
  for (const prefix of ['[x](<', '[x](target "']) {
    const line = prefix.repeat(2000) + '[kept](#intro)';
    const metrics = { indexedCharacters: 0, candidates: 0 };
    assert.ok(destinations([line], metrics).some(link => link.target === '#intro'));
    assert.equal(metrics.indexedCharacters, line.length);
    assert.ok(metrics.candidates <= line.length);
  }
});

test('explicit anchors require actual attribute names and balanced quotes outside code', () => {
  const tick = String.fromCharCode(96);
  const lines = [
    '<a data-id="ghost"></a>',
    '<a title="id=\'ghost\'" id="real"></a>',
    '<a id="mismatch\'>',
    '<a id="first" name="second"></a>',
    '<a title="greater > than" ID = "upper"></a>',
    '<a id="first-duplicate" id="second-duplicate"></a>',
    '<article title="<a id=\'nested\'>"></article>',
    tick + '<a id="code-example"></a>' + tick,
  ];
  const ids = headingIds(visibleLines(lines.join('\n')));
  assert.deepEqual([...ids], ['real', 'first', 'second', 'upper', 'first-duplicate']);
  const docs = new Map([['README.md', lines.join('\n') + '\n[bad](#ghost)\n[ok](#real)']]);
  assert.deepEqual(checkLinks(new Set(docs.keys()), docs).errors.map(error => error.target), ['#ghost']);
});

test('preserves supported master constructs lost in the parallel parser', () => {
  assert.deepEqual(destinations([
    '[x](file.md "title [example]")',
    '[ref]: a(b).md',
    '[ok](<file[1].md>)',
    '[bad](<unclosed [valid](#intro)',
  ]).map(link => link.target), ['file.md', 'a(b).md', 'file[1].md', '#intro']);
  assert.ok(headingIds(['# Title ###']).has('title'));
  const tick = String.fromCharCode(96);
  assert.deepEqual(destinations([tick + '[' + tick + ' ' + tick + '[ignored](missing)' + tick]), []);
});
