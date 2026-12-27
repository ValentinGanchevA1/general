'use strict';

function validateConnectedQa(env) {
  const { QA_VERSION, API_HOST, APPROVED_HOST, GOOGLE_WEB_CLIENT_ID_QA } = env;
  if (!/^[1-9][0-9]{0,9}$/.test(QA_VERSION) || Number(QA_VERSION) <= 2795 || Number(QA_VERSION) > 2100000000) {
    throw Error('Expected a QA versionCode above 2795 and at most 2100000000');
  }
  if (!APPROVED_HOST || API_HOST !== APPROVED_HOST || !/^[a-z0-9.-]+$/.test(API_HOST)
      || !API_HOST.includes('.') || API_HOST.endsWith('.') || API_HOST.endsWith('.invalid')
      || API_HOST.includes('g88-api.onrender.com') || API_HOST.includes('api.g88.app')
      || /^[0-9.]+$/.test(API_HOST)) {
    throw Error('Expected the approved non-production QA hostname');
  }
  if (!/^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(GOOGLE_WEB_CLIENT_ID_QA)) {
    throw Error('Expected the QA Web client ID');
  }
}

if (require.main === module) validateConnectedQa(process.env);
module.exports = { validateConnectedQa };
