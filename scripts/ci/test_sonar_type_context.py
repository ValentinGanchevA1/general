"""Disposable fixtures for the data-only context boundary."""
import contextlib
import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sonar_type_context import (
    compare_configs, compare_from_descriptors, pack, record, restore, safe_name, safe_target,
)


def fixture(root):
    (root / "packages/shared").mkdir(parents=True)
    (root / "apps/mobile").mkdir(parents=True)


def archive_bytes(entries):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        for member in entries:
            archive.addfile(member)
    output.seek(0)
    return output


class ContextTests(unittest.TestCase):
    def test_roundtrip_keeps_data_and_internal_links_only(self):
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            root, dest = Path(first), Path(second)
            fixture(root)
            fixture(dest)
            package = root / "node_modules/.pnpm/example/node_modules/example"
            package.mkdir(parents=True)
            (package / "index.d.ts").write_text("export declare const x: number;")
            (package / "package.json").write_text('{"types":"index.d.ts"}')
            (package / "index.js").write_text("throw new Error('never execute');")
            (root / "node_modules/.bin").mkdir()
            (root / "node_modules/.bin/tool").write_text("not copied")
            (root / "node_modules/example").symlink_to(".pnpm/example/node_modules/example")
            (root / "apps/mobile/node_modules").mkdir()
            (root / "apps/mobile/node_modules/example").symlink_to("../../../node_modules/example")
            (root / "packages/shared/dist").mkdir()
            (root / "packages/shared/dist/index.d.ts").write_text("export {};")
            (root / "packages/shared/dist/index.js").write_text("not copied")
            output = io.BytesIO()
            pack(root, output)
            output.seek(0)
            inventory_output = io.StringIO()
            with contextlib.redirect_stdout(inventory_output):
                restore(dest, output)
            inventory = json.loads(inventory_output.getvalue().splitlines()[-1])
            self.assertEqual(inventory["context_inventory"], {
                "directories": 7, "symlinks": 2, "json": 1, "declarations": 2,
            })
            self.assertEqual(inventory["bytes"], (
                (package / "index.d.ts").stat().st_size
                + (package / "package.json").stat().st_size
                + (root / "packages/shared/dist/index.d.ts").stat().st_size
            ))
            self.assertTrue((dest / "apps/mobile/node_modules/example/index.d.ts").is_file())
            self.assertFalse((dest / "node_modules/example/index.js").exists())
            self.assertFalse((dest / "node_modules/.bin").exists())
            self.assertFalse((dest / "packages/shared/dist/index.js").exists())

    def test_rejects_path_traversal_and_noncontext_roots(self):
        for name in ("../escape", "/etc/passwd", "node_modules/../x",
                     ".github/workflows/x.yml", "node_modules/.bin/run",
                     "node_modules/a\\b", "node_modules/a\nb"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                safe_name(name)

    def test_rejects_link_escape(self):
        for target in ("/etc/passwd", "../../escape", "../.git", "../apps/mobile/src"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                safe_target("node_modules/link", target)

    def test_rejects_hardlinks_executable_payload_and_root_links(self):
        entries = (
            record("node_modules/x", tarfile.LNKTYPE, target="node_modules/y"),
            record("node_modules/x.js", tarfile.REGTYPE),
            record("node_modules", tarfile.SYMTYPE, target="packages/shared"),
        )
        for member in entries:
            with self.subTest(member=member.name), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                fixture(root)
                source = archive_bytes([member])
                with self.assertRaises(ValueError):
                    restore(root, source)

    def test_rejects_duplicate_member(self):
        entry = record("node_modules", tarfile.DIRTYPE)
        source = archive_bytes([entry, entry])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture(root)
            with self.assertRaises(ValueError):
                restore(root, source)

    def test_rejects_existing_context_and_missing_roots(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture(root)
            source = archive_bytes([])
            with self.assertRaises(ValueError):
                restore(root, source)
            (root / "node_modules").mkdir()
            source = archive_bytes([])
            with self.assertRaises(ValueError):
                restore(root, source)


    def test_compare_normalizes_only_checkout_local_absolute_excludes(self):
        before = {"compilerOptions": {"outDir": "./dist"}, "files": ["./a.ts"],
                  "exclude": ["/first/apps/backend/dist", "src/**/*.spec.ts"]}
        after = {"compilerOptions": {"outDir": "./dist"}, "files": ["./a.ts"],
                 "exclude": ["/second/apps/backend/dist", "src/**/*.spec.ts"]}
        compare_configs(before, after, "/first", "/second")

    def test_compare_rejects_real_differences_in_files_options_and_excludes(self):
        before = {"compilerOptions": {"strict": True}, "files": ["./a.ts", "./b.ts"],
                  "exclude": ["/first/dist"]}
        baseline = {"compilerOptions": {"strict": True}, "files": ["./a.ts", "./b.ts"],
                    "exclude": ["/second/dist"]}
        changes = (
            {"files": ["./b.ts", "./a.ts"]}, {"files": ["./a.ts"]},
            {"compilerOptions": {"strict": False}}, {"compilerOptions": {"strict": 1}},
            {"exclude": ["/second/other"]}, {"exclude": ["./dist"]},
            {"exclude": ["/second-other/dist"]}, {"exclude": []},
        )
        for change in changes:
            after = {**baseline, **change}
            with self.subTest(change=change), self.assertRaises(ValueError):
                compare_configs(before, after, "/first", "/second")

    def test_compare_rejects_missing_field_and_invalid_exclude(self):
        before = {"exclude": ["/first/dist"]}
        for after in ({}, {"exclude": "/second/dist"}, {"exclude": [1]}):
            with self.subTest(after=after), self.assertRaises(ValueError):
                compare_configs(before, after, "/first", "/second")


    def test_descriptor_comparison_preserves_fail_closed_contract(self):
        before = {"exclude": ["/first/dist"], "files": ["./a.ts"]}
        after = {"exclude": ["/second/dist"], "files": ["./a.ts"]}
        with patch.dict("os.environ", {"BEFORE_ROOT": "/first", "AFTER_ROOT": "/second"}):
            with patch("builtins.open", side_effect=[
                io.StringIO(json.dumps(before)), io.StringIO(json.dumps(after)),
            ]) as opened:
                compare_from_descriptors()
            self.assertEqual([call.args for call in opened.call_args_list], [(3, "r"), (4, "r")])
            self.assertTrue(all(call.kwargs == {"encoding": "utf-8", "closefd": False}
                                for call in opened.call_args_list))
            after["files"] = ["./b.ts"]
            with patch("builtins.open", side_effect=[
                io.StringIO(json.dumps(before)), io.StringIO(json.dumps(after)),
            ]), self.assertRaises(ValueError):
                compare_from_descriptors()


if __name__ == "__main__":
    unittest.main()
