import { reviewManagedInfAttestation } from './staging-attestation-review';

// Exit 2 even when the offline configuration passes. This executable cannot
// grant runtime acceptance, execute a probe or connect to a managed service.
if (require.main === module) {
  process.exitCode = 2;
  process.stdout.write(JSON.stringify(reviewManagedInfAttestation(process.argv.slice(2), process.env)) + '\n');
}
