export function requiresPublicLegalGate(track) {
  const normalizedTrack = String(track ?? '').trim().toLowerCase();
  // Google Play names the open-testing track `beta`; form-factor tracks
  // may prefix the default track name (for example `wear:beta`).
  return /(?:^|:)(?:beta|production)$/.test(normalizedTrack);
}

export function validateProductionLegalUrls({ track, privacyUrl, termsUrl }) {
  if (!requiresPublicLegalGate(track)) {
    return { required: false };
  }

  const urls = [
    ['PRIVACY_POLICY_URL', privacyUrl],
    ['TERMS_OF_SERVICE_URL', termsUrl],
  ];

  for (const [label, value] of urls) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`[legal-gate] ${label} must be a valid URL for a public release.`);
    }

    if (parsed.protocol !== 'https:') {
      throw new Error(`[legal-gate] ${label} must use HTTPS for a public release.`);
    }
  }

  if (privacyUrl === termsUrl) {
    throw new Error(
      '[legal-gate] Public release blocked: Terms of Service still resolves to the Privacy Policy. Resolve issue #592 and publish a dedicated Terms document first.',
    );
  }

  return { required: true };
}
