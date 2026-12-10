import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Path;
import java.security.CodeSigner;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.zip.ZipFile;

/** Fail closed on unsigned, tampered, mixed-signer or wrong-signer AAB payloads. */
public final class VerifyAabSigner {
    // Public fingerprint of the repository QA debug certificate, not a credential.
    private static final String QA_DEBUG_SHA256 =
        "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c";

    private VerifyAabSigner() {}

    private static boolean signatureMetadata(String name) {
        String upper = name.toUpperCase(Locale.ROOT);
        if (!upper.startsWith("META-INF/")) return false;
        String leaf = upper.substring("META-INF/".length());
        return !leaf.contains("/") && (leaf.equals("MANIFEST.MF") ||
            leaf.endsWith(".SF") || leaf.endsWith(".RSA") ||
            leaf.endsWith(".DSA") || leaf.endsWith(".EC"));
    }

    private static void verifyEntry(JarFile jar, JarEntry entry, String expected) throws Exception {
        // JarFile verifies digests/signatures only after the entire entry is consumed.
        try (InputStream input = jar.getInputStream(entry)) {
            input.transferTo(OutputStream.nullOutputStream());
        }
        CodeSigner[] signers = entry.getCodeSigners();
        if (signers == null || signers.length != 1) {
            throw new SecurityException("Expected exactly one verified payload signer");
        }
        var chain = signers[0].getSignerCertPath().getCertificates();
        if (chain.isEmpty() || !(chain.get(0) instanceof X509Certificate leaf)) {
            throw new SecurityException("Missing X.509 signer certificate");
        }
        String fingerprint = HexFormat.of().formatHex(
            MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded()));
        if (!expected.equals(fingerprint)) {
            throw new SecurityException("Payload signer does not match approved upload certificate");
        }
    }

    static void verify(Path bundle, String expected) throws Exception {
        if (expected == null || !expected.matches("[0-9a-f]{64}") || expected.equals(QA_DEBUG_SHA256)) {
            throw new SecurityException("Missing, malformed or QA debug upload certificate pin");
        }
        Set<String> names = new HashSet<>();
        boolean baseManifest = false;
        try (JarFile jar = new JarFile(bundle.toFile(), true, ZipFile.OPEN_READ)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                JarEntry entry = entries.nextElement();
                if (!names.add(entry.getName())) {
                    throw new SecurityException("Duplicate archive entry");
                }
                if (entry.isDirectory() || signatureMetadata(entry.getName())) continue;
                verifyEntry(jar, entry, expected);
                baseManifest |= entry.getName().equals("base/manifest/AndroidManifest.xml");
            }
        }
        if (!baseManifest) {
            throw new SecurityException("Missing signed AAB base manifest");
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Expected one AAB path");
        verify(Path.of(args[0]), System.getenv("EXPECTED_UPLOAD_CERT_SHA256"));
        System.out.println("All AAB payload entries have the exact approved upload certificate.");
    }
}
