# Synthetic fixtures; no repository write, credential, network or job execution.
require_relative 'oidc-workflow-inventory'

module OidcWorkflowInventoryTest
  AUDIT = OidcWorkflowInventory
  SONAR = '.github/workflows/sonarcloud.yml'.freeze
  AWS = '.github/workflows/policy-validator-cfn.yml'.freeze
  PLAIN = '.github/workflows/plain.yml'.freeze
  SHA = 'a' * 40
  GUARD = AUDIT::FALSE_GUARD
  SONAR_EVENTS = "on:\n  push:\n    branches: [master]\n  pull_request:\n    branches: [master]\n    types: [opened, synchronize, reopened, ready_for_review]\n".freeze
  READ_PERMISSIONS = '{contents: read}'.freeze
  OIDC_WRITE = 'id-token: write'.freeze
  OIDC_PERMISSIONS = "{#{OIDC_WRITE}}".freeze

  class AssertionFailure < StandardError; end

  BASE = "#{SONAR_EVENTS}permissions: #{READ_PERMISSIONS}\njobs:\n  sonarqube-scanner:\n    if: #{GUARD}\n    permissions: #{OIDC_PERMISSIONS}\n    runs-on: ubuntu-latest\n".freeze

  def self.check(condition)
    raise AssertionFailure, 'assertion failed' unless condition
  end

  def self.reject
    yield
    raise AssertionFailure, 'expected fail-closed rejection'
  rescue AUDIT::Invalid
    true
  end

  def self.run
    check(AUDIT.audit(SONAR, BASE).fetch('dormant') == ['sonarqube-scanner'])
    aws = BASE.sub(SONAR_EVENTS, "on: [pull_request, push, workflow_dispatch]\n").sub('sonarqube-scanner:', 'policy-validator:')
    check(AUDIT.audit(AWS, aws).fetch('dormant') == ['policy-validator'])
    ordinary = "on: push\njobs: {build: {runs-on: ubuntu-latest}}\n"
    check(AUDIT.audit(PLAIN, ordinary).fetch('dormant').empty?)
    reject { AUDIT.audit(SONAR, BASE.sub(GUARD, 'true')) }
    reject { AUDIT.audit(SONAR, BASE.sub("    if: #{GUARD}\n", '')) }
    reject { AUDIT.audit(SONAR, BASE.sub(GUARD, '${{ vars.ENABLED }}')) }
    reject { AUDIT.audit(PLAIN, BASE) }
    reject { AUDIT.audit(SONAR, BASE.sub(READ_PERMISSIONS, OIDC_PERMISSIONS)) }
    reject { AUDIT.audit(SONAR, BASE.sub(READ_PERMISSIONS, 'write-all')) }
    reject { AUDIT.audit(SONAR, BASE.sub(OIDC_PERMISSIONS, 'write-all')) }
    reject { AUDIT.audit(SONAR, BASE.sub(SONAR_EVENTS, "on: [pull_request, push]\n")) }
    reject { AUDIT.audit(SONAR, BASE.sub(SONAR_EVENTS, "on: [pull_request, pull_request_target]\n")) }
    reject { AUDIT.audit(SONAR, BASE.sub(SONAR_EVENTS, "on: [pull_request, workflow_call]\n")) }
    reject { AUDIT.audit(SONAR, BASE.sub('branches: [master]', 'branches: ["**"]')) }
    reject { AUDIT.audit(SONAR, BASE.sub("  push:\n    branches: [master]\n", "  push:\n    branches: [master]\n    tags: ['*']\n")) }
    reject { AUDIT.audit(SONAR, BASE.sub('types: [opened, synchronize, reopened, ready_for_review]', 'types: [opened]')) }
    reject { AUDIT.audit(SONAR, BASE.sub(OIDC_WRITE, 'id-token: none')) }
    reject { AUDIT.audit(SONAR, BASE.sub(OIDC_WRITE, 'id-token: read, id-token: write')) }
    reject { AUDIT.audit(SONAR, BASE.sub(OIDC_WRITE, 'id-token: ${{ vars.GRANT }}')) }
    reject { AUDIT.audit(SONAR, BASE.sub(READ_PERMISSIONS, '&p {contents: read}').sub(OIDC_PERMISSIONS, '*p')) }
    reject { AUDIT.audit(SONAR, BASE.sub('runs-on: ubuntu-latest', 'uses: org/repo/.github/workflows/call.yml@main')) }
    reject { AUDIT.audit(SONAR, BASE + "---\non: push\n") }
    record = "100644 blob #{SHA}\t#{PLAIN}\0"
    check(AUDIT.git_inventory(record) == { PLAIN => SHA })
    reject { AUDIT.git_inventory(record + record) }
    reject { AUDIT.git_inventory(record.delete_suffix("\0")) }
    reject { AUDIT.git_inventory(record.sub('100644', '120000')) }
    reject { AUDIT.git_inventory(record.sub('plain.yml', '../plain.yml')) }
    reject { AUDIT.verify_snapshot({ PLAIN => SHA }, {}) }
    reject { AUDIT.verify_snapshot({}, { PLAIN => SHA }) }
    reject { AUDIT.verify_snapshot({ PLAIN => SHA }, { PLAIN => 'b' * 40 }) }
    check(AUDIT.blob_id('') == 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')
    puts 'OIDC inventory: 31 synthetic assertions passed'
  end
end

OidcWorkflowInventoryTest.run
