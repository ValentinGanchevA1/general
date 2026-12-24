"""Disposable fixtures for the data-only context boundary."""
import contextlib
import hashlib
import stat
import warnings
import zipfile
import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sonar_master_evidence_zip import prepare_evidence, validate_digests, validate_member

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




# CONFIG-11B.2-A: outer GitHub artifact ZIPs; inner context tar is still data-only.
LCOV_BACKEND = "backend/coverage/lcov.sonar.info"
LCOV_MOBILE = "mobile/coverage/lcov.sonar.info"
CONTEXT_TAR = "nexus-sonar-context.tar.gz"
ZIP_LCOV = "lcov.zip"
ZIP_CONTEXT = "context.zip"


def sha256_bytes(value):
    return hashlib.sha256(value).hexdigest()


def write_zip(path, members):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, value in members:
                archive.writestr(name, value)


def zip_fixture(root, lcov=None, context=None):
    backend = b"SF:apps/backend/src/a.ts\nDA:1,1\nend_of_record\n"
    mobile = b"SF:apps/mobile/src/a.tsx\nDA:1,1\nend_of_record\n"
    tar = b"opaque compressed context fixture"
    write_zip(root / ZIP_LCOV, lcov if lcov is not None else [
        (LCOV_BACKEND, backend), (LCOV_MOBILE, mobile),
    ])
    write_zip(root / ZIP_CONTEXT, context if context is not None else [(CONTEXT_TAR, tar)])
    return {
        "lcovArchive": sha256_bytes((root / ZIP_LCOV).read_bytes()),
        "contextArchive": sha256_bytes((root / ZIP_CONTEXT).read_bytes()),
        "backend": sha256_bytes(backend), "mobile": sha256_bytes(mobile),
        "context": sha256_bytes(tar),
    }


class MasterEvidenceZipTests(unittest.TestCase):
    def assert_blocked(self, root, digests):
        with self.assertRaises((ValueError, OSError, RuntimeError, zipfile.BadZipFile)):
            prepare_evidence(root, digests)
        self.assertEqual(list(root.glob("master-evidence-*")), [])

    def test_extracts_only_five_verified_files_into_new_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            digests = zip_fixture(root)
            output = prepare_evidence(root, digests)
            expected = {
                ZIP_LCOV: "lcovArchive", ZIP_CONTEXT: "contextArchive",
                LCOV_BACKEND: "backend", LCOV_MOBILE: "mobile", CONTEXT_TAR: "context",
            }
            actual = {str(p.relative_to(output)) for p in output.rglob("*") if p.is_file()}
            self.assertEqual(actual, set(expected))
            for filename, key in expected.items():
                self.assertEqual(sha256_bytes((output / filename).read_bytes()), digests[key])
            self.assertFalse((root / LCOV_BACKEND).exists())
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o700)

    def test_rejects_archive_digest_and_inner_digest_tampering(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            expected = zip_fixture(root)
            for key in expected:
                with self.subTest(key=key):
                    self.assert_blocked(root, {**expected, key: "0" * 64})

    def test_rejects_traversal_absolute_extra_duplicate_and_missing_members(self):
        backend = (LCOV_BACKEND, b"a")
        mobile = (LCOV_MOBILE, b"b")
        for members in (
            [backend, mobile, ("../escape", b"x")],
            [backend, ("/absolute", b"x")],
            [backend, mobile, ("extra.txt", b"x")],
            [backend, backend], [backend], [],
        ):
            with self.subTest(members=members), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                self.assert_blocked(root, zip_fixture(root, lcov=members))
                self.assertFalse((root / "escape").exists())

    def test_rejects_symlink_and_nonregular_member_types(self):
        for kind in (stat.S_IFLNK, stat.S_IFIFO, stat.S_IFDIR, stat.S_IFBLK):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                member = zipfile.ZipInfo(CONTEXT_TAR)
                member.create_system = 3
                member.external_attr = (kind | 0o600) << 16
                self.assert_blocked(root, zip_fixture(root, context=[(member, b"x")]))

    def test_rejects_missing_empty_symlink_and_fifo_archives(self):
        for kind in ("missing", "empty", "symlink", "fifo"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                digests = zip_fixture(root)
                source = root / ZIP_LCOV
                source.unlink()
                if kind == "empty":
                    source.touch()
                if kind == "symlink":
                    source.symlink_to(root / ZIP_CONTEXT)
                if kind == "fifo":
                    import os
                    os.mkfifo(source)
                self.assert_blocked(root, digests)

    def test_rejects_invalid_size_encryption_and_compression_metadata(self):
        allowed = {CONTEXT_TAR: ("context", 8)}
        member = zipfile.ZipInfo(CONTEXT_TAR)
        for size in (0, 9):
            member.file_size = size
            with self.subTest(size=size), self.assertRaises(ValueError):
                validate_member(member, allowed)
        member.file_size = 1
        member.flag_bits = 1
        with self.assertRaises(ValueError):
            validate_member(member, allowed)
        member.flag_bits = 0
        member.compress_type = zipfile.ZIP_BZIP2
        with self.assertRaises(ValueError):
            validate_member(member, allowed)

    def test_rejects_bad_digest_shape_before_touching_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            expected = zip_fixture(root)
            for value in (None, {}, {**expected, "extra": "a" * 64},
                          {**expected, "mobile": "A" * 64},
                          {**expected, "context": "a" * 64 + "\n"}):
                with self.subTest(value=value), self.assertRaises(ValueError):
                    validate_digests(value)
            self.assertEqual(list(root.glob("master-evidence-*")), [])


if __name__ == "__main__":
    unittest.main()
