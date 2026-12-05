"""Inspect a real, credential-free Android bundle; never install or contact its API."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

ANDROID = "{http://schemas.android.com/apk/res/android}"
EXPECTED_ABIS = {"arm64-v8a", "armeabi-v7a", "x86", "x86_64"}
BUNDLE_ENTRY = "base/assets/index.android.bundle"
FORBIDDEN = {"android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inspect_archive(path):
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), "Duplicate archive entries")
        for entry in ("BundleConfig.pb", "base/manifest/AndroidManifest.xml",
                      "base/dex/classes.dex", BUNDLE_ENTRY):
            require(entry in names and archive.getinfo(entry).file_size > 0,
                    "Missing or empty required AAB entry: " + entry)
        js = archive.read(BUNDLE_ENTRY)
        require(b"android-ci.invalid" in js, "Invalid QA API hostname missing from JS bundle")
        abis = {name.split("/")[2] for name in names
                if re.fullmatch(r"base/lib/[^/]+/[^/]+\.so", name)}
        require(abis == EXPECTED_ABIS, "Unexpected native ABI set")
        return {"bytes": path.stat().st_size, "sha256": sha256_file(path),
                "jsBytes": len(js), "jsSha256": hashlib.sha256(js).hexdigest(),
                "abis": sorted(abis)}


def verify_manifest(path):
    root = ET.parse(path).getroot()
    require(root.tag == "manifest", "Unexpected manifest root")
    require(root.get("package") == "com.g88.qa", "Not the isolated QA package")
    require(root.get(ANDROID + "versionName") == "1.0.0-qa", "Not the QA version")
    require(root.get(ANDROID + "versionCode") == os.environ["GITHUB_RUN_NUMBER"],
            "Unexpected version code")
    app = root.find("application")
    require(app is not None and app.get(ANDROID + "usesCleartextTraffic") == "false",
            "QA release permits cleartext traffic")
    require(app.get(ANDROID + "debuggable") != "true", "Release bundle is debuggable")
    permissions = {child.get(ANDROID + "name") for child in root
                   if child.tag.startswith("uses-permission")}
    require(not permissions & FORBIDDEN, "Forbidden broad media permission")
    schemes = {element.get(ANDROID + "scheme") for element in root.iter("data")}
    require("nexa-qa" in schemes and "nexa" not in schemes, "QA deep-link isolation missing")
    return {"packageName": root.get("package"),
            "versionName": root.get(ANDROID + "versionName"),
            "versionCode": root.get(ANDROID + "versionCode")}


def main():
    handoff = len(sys.argv) == 4 and sys.argv[1] == "--handoff"
    if handoff:
        bundle, metadata_path = map(Path, sys.argv[2:])
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        require(metadata["archive"] == inspect_archive(bundle), "Archive metadata mismatch")
        require(metadata["packageName"] == "com.g88.qa", "QA package metadata mismatch")
        require(metadata["sourceSha"] == os.environ["EXPECTED_SOURCE_SHA"], "Source SHA mismatch")
        require(metadata["signerSha256"] == os.environ["EXPECTED_UPLOAD_CERT_SHA256"], "Signer pin mismatch")
        require(metadata["runId"] == os.environ["GITHUB_RUN_ID"], "Run ID mismatch")
        require(metadata["versionCode"] == os.environ["GITHUB_RUN_NUMBER"], "Version code mismatch")
        require(metadata["apiHostname"] == "android-ci.invalid", "API hostname metadata mismatch")
        print("Exact-source QA AAB handoff verified.")
    else:
        bundle, manifest = map(Path, sys.argv[1:])
        metadata = {"schemaVersion": 1,
                    "sourceSha": os.environ["EXPECTED_SOURCE_SHA"],
                    "workflowEventSha": os.environ["GITHUB_SHA"],
                    "runId": os.environ["GITHUB_RUN_ID"],
                    "runAttempt": os.environ["GITHUB_RUN_ATTEMPT"],
                    "signerSha256": os.environ["EXPECTED_UPLOAD_CERT_SHA256"],
                    "apiHostname": "android-ci.invalid", "bundletoolVersion": "1.18.2",
                    **verify_manifest(manifest), "archive": inspect_archive(bundle)}
        bundle.with_name("qa-aab-metadata.json").write_text(
            json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(metadata, indent=2))


if __name__ == "__main__":
    main()
