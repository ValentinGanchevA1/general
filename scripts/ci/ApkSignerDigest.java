import com.android.apksig.ApkVerifier;
import java.io.File;
import java.security.MessageDigest;
import java.util.HexFormat;

// Use the SDK verifier directly so CLI formatting cannot affect signer identity.
class ApkSignerDigest {
    public static void main(String[] args) throws Exception {
        var result = new ApkVerifier.Builder(new File(args[0])).build().verify();
        if (!result.isVerified()) {
            throw new SecurityException("APK signature verification failed: " + result.getErrors());
        }
        var signers = result.getSignerCertificates();
        if (signers.size() != 1) {
            throw new SecurityException("Expected one APK signer, found " + signers.size());
        }
        var digest = MessageDigest.getInstance("SHA-256").digest(signers.get(0).getEncoded());
        System.out.println(HexFormat.of().formatHex(digest));
    }
}
