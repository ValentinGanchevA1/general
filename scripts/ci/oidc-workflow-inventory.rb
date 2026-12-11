# Diagnostic-only GitHub workflow audit. No process spawning, authentication or network.
require 'psych'
require 'json'
require 'digest'

module OidcWorkflowInventory
  WORKFLOW_PATH = %r{\A\.github/workflows/[A-Za-z0-9_.-]+\.ya?ml\z}
  SONAR_WORKFLOW = '.github/workflows/sonarcloud.yml'.freeze
  DORMANT = {
    '.github/workflows/policy-validator-cfn.yml' => 'policy-validator',
    SONAR_WORKFLOW => 'sonarqube-scanner'
  }.freeze
  EVENTS = {
    '.github/workflows/policy-validator-cfn.yml' => %w[pull_request push workflow_dispatch],
    SONAR_WORKFLOW => %w[pull_request push]
  }.freeze
  FALSE_GUARD = '${{ false }}'.freeze
  class Invalid < StandardError; end

  def self.scalar(node)
    raise Invalid, 'expected scalar YAML node' unless node.is_a?(Psych::Nodes::Scalar)
    node.value
  end

  def self.mapping(node)
    raise Invalid, 'expected YAML mapping' unless node.is_a?(Psych::Nodes::Mapping)
    result = {}
    node.children.each_slice(2) do |key, value|
      name = scalar(key)
      raise Invalid, 'duplicate or merge YAML key' if name == '<<' || result.key?(name)
      result[name] = value
    end
    result
  end

  def self.validate_nodes(node)
    if node.is_a?(Psych::Nodes::Alias) || (node.respond_to?(:anchor) && node.anchor) ||
       (node.respond_to?(:tag) && node.tag)
      raise Invalid, 'YAML aliases, anchors and explicit tags are not supported'
    end
    mapping(node) if node.is_a?(Psych::Nodes::Mapping)
    (node.children || []).each { |child| validate_nodes(child) }
  end

  def self.document(source)
    stream = Psych.parse_stream(source)
    raise Invalid, 'expected exactly one YAML document' unless stream.children.size == 1
    root = stream.children.first.root
    validate_nodes(root)
    mapping(root)
  rescue Psych::SyntaxError
    raise Invalid, 'invalid workflow YAML'
  end

  def self.events(node)
    values = case node
             when Psych::Nodes::Mapping then mapping(node).keys
             when Psych::Nodes::Sequence then node.children.map { |child| scalar(child) }
             else [scalar(node)]
             end
    raise Invalid, 'invalid workflow events' if values.empty? || values.uniq != values ||
                                                  values.any? { |event| !event.match?(/\A[a-z_]+\z/) }
    values.sort
  end

  def self.grant(node)
    return 'inherited' if node.nil?
    if node.is_a?(Psych::Nodes::Scalar)
      raise Invalid, 'unsupported or write-all permissions' unless scalar(node) == 'read-all'
      return 'none'
    end
    permissions = mapping(node).transform_values { |value| scalar(value) }
    unless permissions.values.all? { |value| %w[read write none].include?(value) }
      raise Invalid, 'unsupported permission value'
    end
    token = permissions.fetch('id-token', 'none')
    raise Invalid, 'unsupported id-token permission' unless %w[none write].include?(token)
    token
  end

  def self.sequence(node)
    raise Invalid, 'expected YAML sequence' unless node.is_a?(Psych::Nodes::Sequence)
    node.children.map { |child| scalar(child) }
  end

  def self.validate_sonar_events(node)
    triggers = mapping(node)
    push = mapping(triggers.fetch('push'))
    pr = mapping(triggers.fetch('pull_request'))
    unless push.keys == ['branches'] && sequence(push.fetch('branches')) == ['master'] &&
           pr.keys.sort == %w[branches types] && sequence(pr.fetch('branches')) == ['master'] &&
           sequence(pr.fetch('types')) == %w[opened synchronize reopened ready_for_review]
      raise Invalid, 'unexpected Sonar event scope'
    end
  end

  def self.audit(path, source)
    root = document(source)
    triggers = events(root.fetch('on'))
    validate_sonar_events(root.fetch('on')) if path == SONAR_WORKFLOW
    global = grant(root['permissions'])
    raise Invalid, 'global OIDC write is forbidden' if global == 'write'
    jobs = mapping(root.fetch('jobs'))
    raise Invalid, 'workflow has no jobs' if jobs.empty?
    allowed = DORMANT[path]
    grants = []
    jobs.each do |name, node|
      job = mapping(node)
      raise Invalid, 'unreviewed reusable workflow call' if job.key?('uses')
      next unless grant(job['permissions']) == 'write'
      raise Invalid, 'unexpected OIDC write grant' unless name == allowed
      unless job.key?('if') && scalar(job['if']) == FALSE_GUARD
        raise Invalid, 'privileged job requires literal false interlock'
      end
      grants << name
    end
    if allowed && (grants != [allowed] || triggers != EVENTS.fetch(path))
      raise Invalid, 'dormant grant or trigger boundary changed'
    end
    { 'path' => path, 'events' => triggers, 'global' => global, 'jobs' => jobs.size, 'dormant' => grants }
  rescue KeyError
    raise Invalid, 'missing workflow events or jobs'
  end

  def self.git_inventory(bytes)
    raise Invalid, 'incomplete Git tree' unless bytes.end_with?("\0")
    result = {}
    bytes.split("\0").each do |record|
      header, path = record.split("\t", 2)
      next unless path && path.start_with?('.github/workflows/')
      raise Invalid, 'unexpected workflow path' unless WORKFLOW_PATH.match?(path)
      match = /\A100644 blob ([a-f0-9]{40})\z/.match(header)
      raise Invalid, 'workflow is not a regular Git blob' unless match
      raise Invalid, 'duplicate workflow path' if result.key?(path)
      result[path] = match[1]
    end
    result
  end

  def self.verify_snapshot(actual, expected)
    raise Invalid, 'workflow inventory or content drift' unless actual == expected
  end

  def self.blob_id(bytes)
    Digest::SHA1.hexdigest("blob #{bytes.bytesize}\0".b + bytes)
  end

  def self.run(root, input)
    expected = JSON.parse(File.read(File.join(root, 'scripts/ci/oidc-workflow-baseline.json')))
    actual = git_inventory(input)
    verify_snapshot(actual, expected.fetch('workflows'))
    %w[.github .github/workflows].each do |directory|
      raise Invalid, 'symlink workflow directory' if File.symlink?(File.join(root, directory))
    end
    rows = actual.keys.sort.map do |path|
      filename = File.join(root, path)
      raise Invalid, 'unsafe workflow file' if File.symlink?(filename) || !File.file?(filename)
      bytes = File.binread(filename)
      raise Invalid, 'workflow checkout differs from committed blob' unless blob_id(bytes) == actual.fetch(path)
      audit(path, bytes)
    end
    dormant = rows.sum { |row| row.fetch('dormant').size }
    raise Invalid, 'expected two dormant grants' unless dormant == DORMANT.size
    puts JSON.generate({ 'diagnosticOnly' => true, 'workflows' => rows.size,
                         'dormantGrants' => dormant, 'runnableExplicitGrants' => 0, 'inventory' => rows })
  end
end

if $PROGRAM_NAME == __FILE__
  OidcWorkflowInventory.run(File.expand_path('../..', __dir__), $stdin.binmode.read)
end
