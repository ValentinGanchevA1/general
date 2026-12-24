"""Synthetic-only tests: no application imports, database or device access."""
import codecs
import contextlib
import io
import json
import sys
import unittest
from unittest.mock import patch

from sonar_source_audit import (
    audit, classify_encoding, is_python, main, parse_tree, python_inventory, read_blob,
)

OID = "a" * 40


def tree_entry(mode="100644", kind="blob", name=b"src/a.ts"):
    return f"{mode} {kind} {OID}\t".encode() + name + b"\0"


def batch(data):
    return io.BytesIO(f"{OID} blob {len(data)}\n".encode() + data + b"\n")


class SourceAuditTests(unittest.TestCase):
    def test_strict_utf8_and_crlf(self):
        self.assertEqual(classify_encoding("a.ts", "пример\r\n".encode()),
                         ("source_candidate", "utf8"))

    def test_bom_types_are_distinct(self):
        for marker, label in (
            (codecs.BOM_UTF8, "utf8_bom"),
            (codecs.BOM_UTF16_LE, "utf16_bom"),
            (codecs.BOM_UTF16_BE, "utf16_bom"),
            (codecs.BOM_UTF32_LE, "utf32_bom"),
            (codecs.BOM_UTF32_BE, "utf32_bom"),
        ):
            with self.subTest(label=label):
                self.assertEqual(classify_encoding("a.sql", marker + b"x")[1], label)

    def test_invalid_utf8_and_unknown_nul(self):
        self.assertEqual(classify_encoding("a.ts", b"\xff")[1], "invalid_utf8")
        self.assertEqual(classify_encoding("unknown", b"\0x")[1], "nul_or_binary")
        self.assertEqual(classify_encoding("a.ts", b"x\0")[1], "nul_or_binary")

    def test_binary_candidate_is_distinct(self):
        self.assertEqual(classify_encoding("a.png", b"\x89PNG\0"),
                         ("binary_candidate", "binary_candidate"))

    def test_tree_preserves_paths_and_special_modes(self):
        entries = parse_tree(tree_entry(name=b"dir/a\tb\n.ts")
                             + tree_entry("120000", name=b"link")
                             + tree_entry("160000", "commit", b"submodule"))
        self.assertEqual(entries[0][2], "dir/a\tb\n.ts")
        self.assertEqual([entry[0] for entry in entries], ["100644", "120000", "160000"])

    def test_tree_rejects_malformed_and_duplicate_records(self):
        for data in (b"", tree_entry()[:-1], tree_entry() * 2,
                     tree_entry("100644", "commit"), b"invalid\0"):
            with self.subTest(data=data), self.assertRaises(ValueError):
                parse_tree(data)

    def test_batch_reads_original_bytes(self):
        self.assertEqual(read_blob(batch(b"a\0\xff\n"), OID), b"a\0\xff\n")

    def test_batch_rejects_missing_wrong_and_truncated_blob(self):
        for raw in (b"", b"missing\n", b"b" * 40 + b" blob 0\n\n",
                    f"{OID} blob 4\nx\n".encode()):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                read_blob(io.BytesIO(raw), OID)

    def test_python_extension_and_shebang(self):
        self.assertTrue(is_python("a.pyi", b""))
        self.assertTrue(is_python("tool", b"#!/usr/bin/env python3\n"))
        self.assertFalse(is_python("tool", b"#!/bin/bash\npython3 tool.py"))

    def test_python_compile_never_executes(self):
        result = python_inventory(b"raise RuntimeError('must never execute')\n", 10)
        self.assertEqual(result["native_compile"]["status"], "pass")
        self.assertEqual(result["grammar"]["3.10"]["status"], "pass")

    def test_python_invalid_syntax_and_declared_encoding(self):
        self.assertEqual(python_inventory(b"def invalid(\n", 10)["native_compile"]["status"], "fail")
        source = b"# coding: latin-1\nvalue = '\xe9'\n"
        self.assertEqual(python_inventory(source, 10)["native_compile"]["status"], "pass")
        self.assertEqual(classify_encoding("a.py", source)[1], "invalid_utf8")

    @unittest.skipUnless(sys.version_info >= (3, 11), "requires native Python 3.11+")
    def test_grammar_difference_is_reported(self):
        source = b"try:\n    pass\nexcept* ValueError:\n    pass\n"
        result = python_inventory(source, 11)
        self.assertEqual(result["grammar"]["3.10"]["status"], "fail")
        self.assertEqual(result["grammar"]["3.11"]["status"], "pass")

    def test_audit_reports_metadata_without_source_and_counts_special_entries(self):
        entries = parse_tree(tree_entry(name=b"bad.ts") + tree_entry("120000", name=b"link"))
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            audit(entries, batch(b"PRIVATE_FIXTURE\xff"), 10)
        self.assertNotIn("PRIVATE_FIXTURE", output.getvalue())
        records = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(records[0]["blob"], OID)
        self.assertEqual(records[-1]["counts"]["regular_blobs"], 1)
        self.assertEqual(records[-1]["counts"]["symlink"], 1)
        self.assertEqual(records[-1]["counts"]["invalid_utf8"], 1)

    def test_audit_rejects_trailing_batch_data(self):
        entries = parse_tree(tree_entry())
        stream = io.BytesIO(batch(b"ok").getvalue() + b"x")
        with self.assertRaises(ValueError):
            audit(entries, stream, 10)

    def test_cli_rejects_all_extra_path_arguments_before_io(self):
        for args in (["audit", "../../secret"], ["objects", "/etc/passwd"],
                     ["unknown"], []):
            with self.subTest(args=args), patch.object(sys, "argv", ["audit.py", *args]):
                with patch("builtins.open") as opened, self.assertRaises(SystemExit):
                    main()
                opened.assert_not_called()

    def test_objects_mode_consumes_only_stdin(self):
        source = io.TextIOWrapper(io.BytesIO(tree_entry() + tree_entry("120000", name=b"link")))
        output = io.StringIO()
        with patch.object(sys, "argv", ["audit.py", "objects"]), patch.object(sys, "stdin", source):
            with patch("builtins.open") as opened, contextlib.redirect_stdout(output):
                main()
            opened.assert_not_called()
        self.assertEqual(output.getvalue(), OID + "\n")

    def test_audit_mode_uses_fixed_descriptor_and_blob_stdin(self):
        source = io.TextIOWrapper(batch(b"ok"))
        output = io.StringIO()
        with patch.object(sys, "argv", ["audit.py", "audit"]), patch.object(sys, "stdin", source):
            with patch("builtins.open", return_value=io.BytesIO(tree_entry())) as opened:
                with contextlib.redirect_stdout(output):
                    main()
            opened.assert_called_once_with(3, "rb", closefd=False)
        summary = json.loads(output.getvalue().splitlines()[-1])
        self.assertEqual(summary["counts"]["regular_blobs"], 1)


    def test_python_shebang_version_digits_remain_ascii(self):
        for shebang in (b"#!/usr/bin/python3.10\n", b"#!/usr/bin/env python3.14\n",
                        b"#!/usr/bin/env python\n"):
            with self.subTest(shebang=shebang):
                self.assertTrue(is_python("tool", shebang))
        self.assertFalse(is_python("tool", "#!/usr/bin/python٣\n".encode()))

    def test_audit_preserves_record_order_and_aggregates_all_categories(self):
        entries = parse_tree(
            tree_entry(name=b"ok.py") + tree_entry(name=b"broken.py")
            + tree_entry(name=b"image.png") + tree_entry("120000", name=b"link")
            + tree_entry("160000", "commit", b"module")
        )
        sources = (b"pass\n", b"def broken(\n", b"\x89PNG\0")
        stream = io.BytesIO(b"".join(batch(data).getvalue() for data in sources))
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            audit(entries, stream, 10)
        records = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([item["type"] for item in records], ["python", "python", "summary"])
        self.assertEqual([item["path"] for item in records[:-1]], ["ok.py", "broken.py"])
        summary = records[-1]
        self.assertEqual(summary["counts"], {
            "tree_entries": 5, "regular_blobs": 3, "kind_source_candidate": 2,
            "utf8": 2, "python_files": 2, "python_native_failures": 1,
            "kind_binary_candidate": 1, "binary_candidate": 1,
            "symlink": 1, "submodule": 1,
        })
        self.assertEqual(summary["grammar_failures"], {"3.10": 1})


if __name__ == "__main__":
    unittest.main()
