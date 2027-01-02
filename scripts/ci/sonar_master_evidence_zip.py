"""Dormant master evidence ZIP boundary. Local files only; no provider credentials."""
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import zipfile
from pathlib import Path

MIB = 1024 * 1024
CHUNK = MIB
ARCHIVES = (
    ("lcov.zip", "lcovArchive", 64 * MIB, {
        "backend/coverage/lcov.sonar.info": ("backend", 64 * MIB),
        "mobile/coverage/lcov.sonar.info": ("mobile", 64 * MIB),
    }),
    ("context.zip", "contextArchive", 256 * MIB, {
        "nexus-sonar-context.tar.gz": ("context", 256 * MIB),
    }),
)
DIGEST_KEYS = {"lcovArchive", "contextArchive", "backend", "mobile", "context"}


def validate_digests(expected):
    if not isinstance(expected, dict) or set(expected) != DIGEST_KEYS:
        raise ValueError("invalid digest keys")
    if not all(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value)
               for value in expected.values()):
        raise ValueError("invalid digest syntax")


def copy_verified(source, target, limit, expected, size):
    digest = hashlib.sha256()
    total = 0
    with target.open("xb") as output:
        while True:
            chunk = source.read(CHUNK)
            if not chunk:
                break
            total += len(chunk)
            if total > limit or total > size:
                raise ValueError("evidence size exceeded")
            digest.update(chunk)
            output.write(chunk)
    if total == 0 or total != size or digest.hexdigest() != expected:
        raise ValueError("evidence size or digest mismatch")


def stage_archive(source, target, limit, expected):
    # Linux CI: reject links and avoid blocking on a FIFO before fstat.
    descriptor = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode) or not 0 < metadata.st_size <= limit:
            raise ValueError("invalid archive type or size")
        copy_verified(stream, target, limit, expected, metadata.st_size)


def validated_members(archive, allowed):
    members = archive.infolist()
    names = [entry.filename for entry in members]
    if len(names) != len(allowed) or set(names) != set(allowed):
        raise ValueError("unexpected, missing or duplicate ZIP members")
    for entry in members:
        validate_member(entry, allowed)
    return members


def validate_member(entry, allowed):
    if entry.orig_filename != entry.filename or entry.is_dir():
        raise ValueError("invalid ZIP member name or type")
    if entry.flag_bits & 1 or entry.compress_type not in (
        zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED,
    ):
        raise ValueError("encrypted or unsupported ZIP member")
    mode = stat.S_IFMT(entry.external_attr >> 16)
    if mode not in (0, stat.S_IFREG) or entry.external_attr & 0x10:
        raise ValueError("nonregular ZIP member")
    _, limit = allowed[entry.filename]
    if not 0 < entry.file_size <= limit:
        raise ValueError("invalid ZIP member size")


def extract_verified(staging, archive_name, allowed, expected):
    with zipfile.ZipFile(staging / archive_name, "r") as archive:
        for entry in validated_members(archive, allowed):
            # Destination derives only from the fixed allowlist, never arbitrary ZIP paths.
            key, limit = allowed[entry.filename]
            target = staging / entry.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry, "r") as member:
                copy_verified(member, target, limit, expected[key], entry.file_size)


def prepare_evidence(root, expected):
    """Return a new private evidence directory only after all five digests match.

    The caller must supply expected hashes from trusted same-run metadata and
    producer outputs. This does not authenticate metadata or restore the inner
    context tarball. The caller must keep the dedicated directory isolated.
    """
    validate_digests(expected)
    root = Path(root).resolve(strict=True)
    staging = Path(tempfile.mkdtemp(prefix="master-evidence-", dir=root))
    try:
        for archive_name, digest_key, limit, allowed in ARCHIVES:
            stage_archive(root / archive_name, staging / archive_name, limit,
                          expected[digest_key])
            extract_verified(staging, archive_name, allowed, expected)
    except BaseException:
        shutil.rmtree(staging)
        raise
    return staging


def main():
    if len(sys.argv) != 1:
        raise ValueError("unexpected arguments")
    # Bound input; no user-controlled archive path or destination arguments.
    raw = sys.stdin.buffer.read(8193)
    if len(raw) > 8192:
        raise ValueError("oversized digest input")
    staging = prepare_evidence(Path.cwd(), json.loads(raw))
    print(json.dumps({"status": "EXTRACTED_FOR_REVIEW", "directory": staging.name,
                      "verified_files": 5}))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile):
        print('{"status":"BLOCKED","reason":"INVALID_EVIDENCE"}')
        sys.exit(1)
