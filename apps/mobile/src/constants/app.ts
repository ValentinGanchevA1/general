// App-wide static constants surfaced in the informational screens
// (About / Help & Support / Privacy). Keep in one place so the version string
// and contact address don't drift between screens.

/** App version shown in the UI and used for Sentry release metadata. */
export const APP_VERSION = '1.0.1';

/** Dating is not part of the first public NEXUS release. */
export const DATING_ENABLED = false;

/** Support + data-request contact. Mirrors the privacy policy's contact email. */
export const SUPPORT_EMAIL = 'vganchev6@gmail.com';

/** Canonical hosted privacy policy (Render static site `g88-legal`). */
export const PRIVACY_POLICY_URL = 'https://g88-legal.onrender.com/privacy/';

/** Canonical hosted Terms of Service (Render static site `g88-legal`). */
export const TERMS_OF_SERVICE_URL = 'https://g88-legal.onrender.com/terms/';

/** NEXUS Child Safety Standards page. */
export const CHILD_SAFETY_STANDARDS_URL = 'https://g88-legal.onrender.com/child-safety/';
