# Synthetic fixtures; no repository write, credential, network or job execution.
require_relative 'oidc-workflow-inventory'

module OidcWorkflowInventoryTest
  AUDIT = OidcWorkflowInventory
  SONAR = '.github/workflows/sonarcloud.yml'.freeze
  AWS = '.github/workflows/policy-validator-cfn.yml'.freeze
  PLAIN = '.github/workflows/plain.yml'.freeze
  SHA = 'a' * 40
  GUARD = AUDIT::FALSE_GUARD
  BASE = "on: [pull_request]\npermissions: {contents: read}\njobs:\n  sonarqube-scanner:\n    if: #{GUARD}\n    permissions: {id-token: write}\n    runs-on: ubuntu-latest\n".freeze

  def self.check(condition)
    raise 'assertion failed' unless condition
  end

  def self.reject
    yield
    raise 'expected fail-closed rejection'
  rescue AUDIT::Invalid
    true
  end

  def self.run
    check(AUDIT.audit(SONAR, BASE).fetch('dormant') == ['sonarqube-scanner'])
    aws = BASE.sub('[pull_request]', '[pull_request, push, workflow_dispatch]').sub('sonarqube-scanner:', 'policy-validator:')
    check(AUDIT.audit(AWS, aws).fetch('dormant') == ['policy-validator'])
    ordinary = "on: push\njobs: {build: {runs-on: ubuntu-latest}}\n"
    check(AUDIT.audit(PLAIN, ordinary).fetch('dormant').empty?)
    reject { AUDIT.audit(SONAR, BASE.sub(GUARD, 'true')) }
    reject { AUDIT.audit(SONAR, BASE.sub("    if: #{GUARD}\n", '')) }
    reject { AUDIT.audit(SONAR, BASE.sub(GUARD, '${{ vars.ENABLED }}')) }
    reject { AUDIT.audit(PLAIN, BASE) }
    reject { AUDIT.audit(SONAR, BASE.sub('{contents: read}', '{id-token: write}')) }
    reject { AUDIT.audit(SONAR, BASE.sub('{contents: read}', 'write-all')) }
    reject { AUDIT.audit(SONAR, BASE.sub('{id-token: write}', 'write-all')) }
    reject { AUDIT.audit(SONAR, BASE.sub('[pull_request]', '[pull_request, push]')) }
    reject { AUDIT.audit(SONAR, BASE.sub('[pull_request]', '[pull_request, pull_request_target]')) }
    reject { AUDIT.audit(SONAR, BASE.sub('[pull_request]', '[pull_request, workflow_call]')) }
    reject { AUDIT.audit(SONAR, BASE.sub('id-token: write', 'id-token: none')) }
    reject { AUDIT.audit(SONAR, BASE.sub('id-token: write', 'id-token: read, id-token: write')) }
    reject { AUDIT.audit(SONAR, BASE.sub('id-token: write', 'id-token: ${{ vars.GRANT }}')) }
    reject { AUDIT.audit(SONAR, BASE.sub('{contents: read}', '&p {contents: read}').sub('{id-token: write}', '*p')) }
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
    puts 'OIDC inventory: 28 synthetic assertions passed'
  end
end

OidcWorkflowInventoryTest.run
