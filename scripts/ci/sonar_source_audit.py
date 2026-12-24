"""Read-only exact-revision Git blob diagnostics; never import audited files."""
import ast
import codecs
import json
import re
import sys
import warnings
from collections import Counter
from pathlib import PurePosixPath

REGULAR_MODES = {"100644", "100755"}
TEXT_EXTENSIONS = set(
    ".ts .tsx .js .jsx .mjs .cjs .json .jsonc .yaml .yml .sql .py .pyi .pyw "
    ".md .txt .html .htm .css .scss .xml .svg .sh .bash .ps1 .gradle .kts "
    ".kt .java .swift .m .mm .h .c .cpp .rb .toml .ini .conf .properties "
    ".csv .lock .plist .env .graphql .proto .bat .cmd .dockerfile".split()
)
TEXT_NAMES = {"dockerfile", "makefile", "gemfile", "podfile", ".gitignore",
              ".gitattributes", ".editorconfig", ".nvmrc", ".python-version"}
BINARY_EXTENSIONS = set(
    ".png .jpg .jpeg .gif .webp .ico .avif .pdf .zip .gz .tgz .jar .aar "
    ".apk .aab .keystore .jks .ttf .otf .woff .woff2 .mp4 .mov .mp3 .wav "
    ".so .dll .exe .bin .db .sqlite .xcframework".split()
)
OBJECT_ID = re.compile(r"[0-9a-f]{40}")


def parse_tree(data):
    if not data or not data.endswith(b"\0"):
        raise ValueError("empty or incomplete Git tree")
    entries = []
    paths = set()
    for record in data[:-1].split(b"\0"):
        metadata, separator, raw_path = record.partition(b"\t")
        if not separator or not raw_path or raw_path in paths:
            raise ValueError("invalid or duplicate Git tree path")
        mode, kind, oid = metadata.decode("ascii").split(" ")
        if not OBJECT_ID.fullmatch(oid):
            raise ValueError("invalid Git object identifier")
        if (mode, kind) not in {
            ("100644", "blob"), ("100755", "blob"),
            ("120000", "blob"), ("160000", "commit"),
        }:
            raise ValueError("unexpected Git tree entry type")
        paths.add(raw_path)
        entries.append((mode, oid, raw_path.decode("utf-8", "surrogateescape")))
    return entries


def read_blob(stream, oid):
    header = stream.readline(200).split()
    if len(header) != 3 or header[:2] != [oid.encode("ascii"), b"blob"]:
        raise ValueError("unexpected or missing Git blob")
    size = int(header[2])
    if size < 0:
        raise ValueError("negative Git blob size")
    data = stream.read(size)
    if len(data) != size or stream.read(1) != b"\n":
        raise ValueError("truncated Git blob")
    return data


def text_kind(name):
    path = PurePosixPath(name.lower())
    if path.suffix in TEXT_EXTENSIONS or path.name in TEXT_NAMES:
        return "source_candidate"
    if path.suffix in BINARY_EXTENSIONS:
        return "binary_candidate"
    return "unknown_type"


def classify_encoding(name, data):
    kind = text_kind(name)
    if kind == "binary_candidate":
        return kind, "binary_candidate"
    for marker, label in (
        (codecs.BOM_UTF32_LE, "utf32_bom"), (codecs.BOM_UTF32_BE, "utf32_bom"),
        (codecs.BOM_UTF16_LE, "utf16_bom"), (codecs.BOM_UTF16_BE, "utf16_bom"),
    ):
        if data.startswith(marker):
            return kind, label
    if b"\0" in data:
        return kind, "nul_or_binary"
    try:
        data.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return kind, "invalid_utf8"
    if data.startswith(codecs.BOM_UTF8):
        return kind, "utf8_bom"
    return kind, "utf8"


def is_python(name, data):
    if PurePosixPath(name.lower()).suffix in {".py", ".pyi", ".pyw"}:
        return True
    first = data.split(b"\n", 1)[0]
    return first.startswith(b"#!") and bool(
        re.search(rb"(?:^|[/\s])python(?:\d+(?:\.\d+)*)?(?:\s|$)", first)
    )


def parse_status(data, minor):
    try:
        ast.parse(data, filename="<tracked-python>", feature_version=(3, minor))
    except (SyntaxError, ValueError) as error:
        return {"status": "fail", "line": getattr(error, "lineno", None)}
    return {"status": "pass"}


def python_inventory(data, max_minor):
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            compile(data, "<tracked-python>", "exec", dont_inherit=True)
        except (SyntaxError, ValueError) as error:
            native = {"status": "fail", "line": getattr(error, "lineno", None)}
        else:
            native = {"status": "pass"}
        grammar = {
            f"3.{minor}": parse_status(data, minor)
            for minor in range(10, max_minor + 1)
        }
    return {
        "native_compile": native,
        "grammar": grammar,
        "warning_categories": sorted({item.category.__name__ for item in caught}),
    }


def emit(record):
    # JSON escapes control characters in untrusted paths; never print file contents.
    print(json.dumps(record, ensure_ascii=True, sort_keys=True))


def report_encoding(name, oid, data, counts):
    kind, encoding = classify_encoding(name, data)
    counts["kind_" + kind] += 1
    counts[encoding] += 1
    if encoding not in {"utf8", "binary_candidate"}:
        emit({"type": "encoding", "path": name, "blob": oid,
              "kind": kind, "encoding": encoding})


def report_python(name, oid, data, max_minor, counts, grammar_failures):
    counts["python_files"] += 1
    result = python_inventory(data, max_minor)
    if result["native_compile"]["status"] != "pass":
        counts["python_native_failures"] += 1
    for version, status in result["grammar"].items():
        if status["status"] != "pass":
            grammar_failures[version] += 1
    emit({"type": "python", "path": name, "blob": oid, **result})


def audit(entries, stream, max_minor):
    counts = Counter()
    grammar_failures = Counter()
    for mode, oid, name in entries:
        counts["tree_entries"] += 1
        if mode not in REGULAR_MODES:
            counts["symlink" if mode == "120000" else "submodule"] += 1
            continue
        data = read_blob(stream, oid)
        counts["regular_blobs"] += 1
        report_encoding(name, oid, data, counts)
        if is_python(name, data):
            report_python(name, oid, data, max_minor, counts, grammar_failures)
    if stream.read(1):
        raise ValueError("unexpected trailing Git batch data")
    emit({"type": "summary", "counts": dict(counts),
          "grammar_failures": dict(grammar_failures),
          "runtime": sys.version.split()[0],
          "grammar_versions": [f"3.{minor}" for minor in range(10, max_minor + 1)]})


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in {"objects", "audit"}:
        raise SystemExit("usage: sonar_source_audit.py objects|audit")
    if sys.argv[1] == "objects":
        entries = parse_tree(sys.stdin.buffer.read())
        for mode, oid, _ in entries:
            if mode in REGULAR_MODES:
                print(oid)
        return
    if sys.version_info.major != 3 or sys.version_info.minor < 10:
        raise SystemExit("Python 3.10+ required for grammar inventory")
    # The workflow supplies the committed tree on a fixed inherited descriptor.
    # No CLI argument or tree path is used to open a filesystem path.
    with open(3, "rb", closefd=False) as tree:
        entries = parse_tree(tree.read())
    audit(entries, sys.stdin.buffer, min(sys.version_info.minor, 15))


if __name__ == "__main__":
    main()
