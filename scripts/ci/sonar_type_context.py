"""Data-only TypeScript context handoff; no dependency code is executed."""
import json
import os
import posixpath
import sys
import tarfile
from collections import Counter
from pathlib import Path, PurePosixPath

WORKSPACES = ("apps/admin", "apps/backend", "apps/mobile", "packages/shared", "web")
ROOTS = ("node_modules", *(f"{name}/node_modules" for name in WORKSPACES),
         "packages/shared/dist")
REQUIRED_ROOTS = {"node_modules", "packages/shared/dist"}
MAX_MEMBERS = 250_000
MAX_BYTES = 768 * 1024 * 1024
MAX_FILE = 32 * 1024 * 1024


def allowed_root(name):
    return any(name == root or name.startswith(root + "/") for root in ROOTS)


def data_file(name):
    return name.endswith((".json", ".d.ts", ".d.mts", ".d.cts"))


def safe_name(name):
    if (not name or name.startswith("/") or "\\" in name
            or any(ord(char) < 32 or ord(char) == 127 for char in name)):
        raise ValueError("invalid context path")
    if any(part in {"", ".", "..", ".bin", ".git"} for part in name.split("/")):
        raise ValueError("invalid context path component")
    if not allowed_root(name):
        raise ValueError("context path outside allowed roots")
    return name


def safe_target(name, target):
    if (not target or target.startswith("/") or "\\" in target
            or any(ord(char) < 32 or ord(char) == 127 for char in target)):
        raise ValueError("invalid context link")
    resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
    if resolved in WORKSPACES:
        return resolved
    return safe_name(resolved)


def checked_path(root, name):
    current = root
    for part in PurePosixPath(name).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError("context path traverses symlink")
    return current


def record(name, kind, size=0, target=""):
    entry = tarfile.TarInfo(name)
    entry.mode = 0o755 if kind == tarfile.DIRTYPE else 0o644
    entry.type = kind
    entry.size = size
    entry.linkname = target
    return entry


def pack_link(archive, root, name, path):
    target = os.readlink(path)
    resolved = safe_target(name, target)
    actual = path.resolve(strict=True)
    if not actual.is_relative_to(root):
        raise ValueError("context link escapes checkout")
    if actual.is_dir() or (data_file(name) and data_file(resolved)):
        archive.addfile(record(name, tarfile.SYMTYPE, target=target))


def pack_dir(archive, root, name):
    path = checked_path(root, name)
    archive.addfile(record(name, tarfile.DIRTYPE))
    for child in sorted(path.iterdir(), key=lambda item: item.name):
        if child.name in {".bin", ".git"}:
            continue
        child_name = safe_name(f"{name}/{child.name}")
        if child.is_symlink():
            pack_link(archive, root, child_name, child)
        elif child.is_dir():
            pack_dir(archive, root, child_name)
        elif child.is_file() and data_file(child_name):
            size = child.stat().st_size
            if size > MAX_FILE:
                raise ValueError("context file too large")
            with child.open("rb") as stream:
                archive.addfile(record(child_name, tarfile.REGTYPE, size), stream)


def pack(root, output):
    root = root.resolve(strict=True)
    with tarfile.open(fileobj=output, mode="w|gz", format=tarfile.PAX_FORMAT) as archive:
        for name in ROOTS:
            path = checked_path(root, name)
            if path.is_dir():
                pack_dir(archive, root, name)
            elif name in REQUIRED_ROOTS or path.exists():
                raise ValueError("required context directory missing or invalid")


def validate_member(member):
    name = safe_name(member.name)
    if member.isdir() and member.size == 0:
        return name
    if member.issym() and member.size == 0:
        safe_target(name, member.linkname)
        if name in ROOTS:
            raise ValueError("context root cannot be a symlink")
        return name
    if (member.type in {tarfile.REGTYPE, tarfile.AREGTYPE}
            and data_file(name) and 0 <= member.size <= MAX_FILE):
        return name
    raise ValueError("unsupported context member")


def restore_member(archive, member, destination):
    if member.isdir():
        destination.mkdir()
        return
    if not destination.parent.is_dir():
        raise ValueError("context file has no declared parent")
    stream = archive.extractfile(member)
    if stream is None:
        raise ValueError("context file missing")
    with stream, destination.open("xb") as output:
        data = stream.read(MAX_FILE + 1)
        if len(data) != member.size:
            raise ValueError("context file size mismatch")
        output.write(data)
    destination.chmod(0o644)


def restore_links(root, links):
    for name, target in links:
        destination = checked_path(root, name)
        if not destination.parent.is_dir() or destination.exists():
            raise ValueError("invalid context link destination")
        destination.symlink_to(target)
    for name, _ in links:
        actual = (root / name).resolve(strict=True)
        if not actual.is_relative_to(root):
            raise ValueError("context link escapes restored checkout")
        relative = actual.relative_to(root).as_posix()
        if relative not in WORKSPACES and not allowed_root(relative):
            raise ValueError("context link resolves outside allowed roots")
        if not actual.is_dir() and not data_file(relative):
            raise ValueError("context link resolves to non-data file")


def inventory_kind(member, name):
    if member.isdir():
        return "directories"
    if member.issym():
        return "symlinks"
    return "json" if name.endswith(".json") else "declarations"


def restore(root, source):
    root = root.resolve(strict=True)
    for name in ROOTS:
        if checked_path(root, name).exists():
            raise ValueError("context restore requires a clean checkout")
    seen = set()
    kinds = Counter()
    links = []
    total = 0
    with tarfile.open(fileobj=source, mode="r|gz") as archive:
        for member in archive:
            name = validate_member(member)
            total += member.size
            if name in seen or len(seen) >= MAX_MEMBERS or total > MAX_BYTES:
                raise ValueError("duplicate or oversized context")
            seen.add(name)
            kinds[inventory_kind(member, name)] += 1
            destination = checked_path(root, name)
            if member.issym():
                links.append((name, member.linkname))
            else:
                restore_member(archive, member, destination)
    if not REQUIRED_ROOTS.issubset(seen):
        raise ValueError("required context roots missing")
    restore_links(root, links)
    print(f"Restored data-only context: {len(seen)} members, {total} bytes")
    print(json.dumps({"context_inventory": dict(kinds), "bytes": total}, sort_keys=True))


def normalize_config(config, root):
    """Normalize only checkout-local absolute exclude paths, retaining array order."""
    if not isinstance(config, dict) or not root.startswith("/") or root == "/":
        raise ValueError("invalid TypeScript config comparison input")
    prefix = root.rstrip("/") + "/"
    result = dict(config)
    if "exclude" in result:
        excludes = result["exclude"]
        if not isinstance(excludes, list) or not all(isinstance(item, str) for item in excludes):
            raise ValueError("invalid TypeScript exclude list")
        result["exclude"] = [
            {"checkoutRelative": item[len(prefix):]} if item.startswith(prefix) else item
            for item in excludes
        ]
    return result


def compare_configs(before, after, before_root, after_root):
    left = normalize_config(before, before_root)
    right = normalize_config(after, after_root)
    differing = [
        key for key in sorted(left.keys() | right.keys())
        if key not in left or key not in right
        or json.dumps(left[key], sort_keys=True) != json.dumps(right[key], sort_keys=True)
    ]
    if differing:
        raise ValueError("TypeScript configuration mismatch in fields: " + json.dumps(differing))


def compare_from_descriptors():
    with (
        open(3, "r", encoding="utf-8", closefd=False) as before,
        open(4, "r", encoding="utf-8", closefd=False) as after,
    ):
        compare_configs(json.load(before), json.load(after),
                        os.environ["BEFORE_ROOT"], os.environ["AFTER_ROOT"])


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in {"pack", "restore", "compare"}:
        raise SystemExit("usage: sonar_type_context.py pack|restore|compare")
    if sys.argv[1] == "compare":
        compare_from_descriptors()
        return
    root = Path.cwd()
    if sys.argv[1] == "pack":
        pack(root, sys.stdout.buffer)
    else:
        restore(root, sys.stdin.buffer)


if __name__ == "__main__":
    main()
