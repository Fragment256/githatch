import { describe, it, expect } from 'vitest'
import { parse as parseYaml } from 'yaml'
import {
  generateWorkflowYaml,
  slugify,
  parseOutputDestination,
  parseProvider,
  parsePromptFromYaml,
  taskConfigFromYaml,
  PROVIDER_MODELS,
  type TaskConfig,
} from './yamlGenerator'

describe('slugify', () => {
  it('lowercases and replaces spaces with hyphens', () => {
    expect(slugify('My Weekly Digest')).toBe('my-weekly-digest')
  })

  it('strips non-alphanumeric characters', () => {
    expect(slugify('AI News! (v2)')).toBe('ai-news-v2')
  })

  it('collapses consecutive hyphens', () => {
    expect(slugify('foo  --  bar')).toBe('foo-bar')
  })

  it('trims leading and trailing hyphens', () => {
    expect(slugify('  hello world  ')).toBe('hello-world')
  })

  it('truncates to 40 chars', () => {
    const long = 'a'.repeat(50)
    expect(slugify(long).length).toBeLessThanOrEqual(40)
  })

  it('returns empty string for names composed entirely of special characters', () => {
    expect(slugify('!!! ~~~')).toBe('')
    expect(slugify('---')).toBe('')
  })
})

describe('generateWorkflowYaml — Claude OAuth provider', () => {
  const base: TaskConfig = {
    name: 'Weekly Digest',
    schedule: '0 9 * * 1',
    provider: 'claude_oauth',
    prompt: "Summarise this week's activity and post a comment on issue #42.",
    outputDestination: { type: 'issue_comment', issueNumber: 42 },
  }

  it('produces a string', () => {
    const yaml = generateWorkflowYaml(base)
    expect(typeof yaml).toBe('string')
    expect(yaml.length).toBeGreaterThan(0)
  })

  it('includes the cron schedule', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toContain("'0 9 * * 1'")
  })

  it('includes the workflow_dispatch trigger', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toContain('workflow_dispatch')
  })

  it('uses the claude-code-action with OAuth token', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toContain('anthropics/claude-code-action')
    expect(yaml).toContain('CLAUDE_CODE_OAUTH_TOKEN')
  })

  it('embeds the prompt', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toContain("Summarise this week's activity")
  })

  it('pins checkout and claude-code-action to commit SHAs, not floating tags', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toMatch(/uses: actions\/checkout@[0-9a-f]{40} # v\d+/)
    expect(yaml).toMatch(/uses: anthropics\/claude-code-action@[0-9a-f]{40} # v\d+/)
    expect(yaml).not.toContain('actions/checkout@v4\n')
    expect(yaml).not.toContain('anthropics/claude-code-action@v1\n')
  })

  it('sets output destination to issue comment', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toContain('42')
  })
})

describe('generateWorkflowYaml — allowedTools', () => {
  const task = (output: TaskConfig['outputDestination']): TaskConfig => ({
    name: 'Test',
    provider: 'claude_oauth',
    prompt: 'Do something.',
    outputDestination: output,
  })

  it('uses Bash,Read only for issue_comment', () => {
    const yaml = generateWorkflowYaml(task({ type: 'issue_comment', issueNumber: 1 }))
    expect(yaml).toContain('--allowedTools "Bash,Read"')
    expect(yaml).not.toContain('Write')
  })

  it('uses Bash,Read only for new_issue', () => {
    const yaml = generateWorkflowYaml(task({ type: 'new_issue' }))
    expect(yaml).toContain('--allowedTools "Bash,Read"')
    expect(yaml).not.toContain('Write')
  })

  it('uses full set for file output', () => {
    const yaml = generateWorkflowYaml(task({ type: 'file', filePath: 'out.md' }))
    expect(yaml).toContain('--allowedTools "Bash,Write,Edit,Read"')
  })

  it('uses full set for pull_request', () => {
    const yaml = generateWorkflowYaml(task({ type: 'pull_request' }))
    expect(yaml).toContain('--allowedTools "Bash,Write,Edit,Read"')
  })

  it('uses full set for agent_managed', () => {
    const yaml = generateWorkflowYaml(task({ type: 'agent_managed' }))
    expect(yaml).toContain('--allowedTools "Bash,Write,Edit,Read"')
  })
})

describe('generateWorkflowYaml — output destinations', () => {
  const baseTask = (output: TaskConfig['outputDestination']): TaskConfig => ({
    name: 'Test Task',
    schedule: '0 8 * * *',
    provider: 'claude_oauth',
    prompt: 'Do something.',
    outputDestination: output,
  })

  it('generates new_issue output type', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'new_issue' }))
    expect(yaml).toContain('new_issue')
  })

  it('generates file commit output type with path', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: 'reports/weekly.md' }))
    expect(yaml).toContain('reports/weekly.md')
  })

  it('generates pull_request output type with gh pr create instruction', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'pull_request' }))
    expect(yaml).toContain('pull_request')
    expect(yaml).toContain('gh pr create')
    expect(yaml).toContain('pull-requests: write')
  })

  it('generates agent_managed output type with no appended instruction', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'agent_managed' }))
    expect(yaml).toContain('agent_managed')
    expect(yaml).toContain('pull-requests: write')
    expect(yaml).not.toContain('gh pr create')
    expect(yaml).not.toContain('gh issue')
  })

  it('does not include pull-requests permission for non-PR types', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'new_issue' }))
    expect(yaml).not.toContain('pull-requests')
  })

  it('appends a failure notification step that comments on the tracking issue for issue_comment output', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'issue_comment', issueNumber: 42 }))
    expect(yaml).toContain('if: failure()')
    expect(yaml).toContain('GH_TOKEN: ${{ github.token }}')
    expect(yaml).toContain('gh issue comment 42')
    expect(yaml).toContain(
      '${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}',
    )
  })

  it('appends a failure notification step that creates a new issue for new_issue output', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'new_issue' }))
    expect(yaml).toContain('if: failure()')
    expect(yaml).toContain('gh issue create')
  })

  it('appends a failure notification step that creates a new issue for file output', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: 'reports/weekly.md' }))
    expect(yaml).toContain('if: failure()')
    expect(yaml).toContain('gh issue create')
  })

  it('appends a failure notification step that creates a new issue for pull_request output', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'pull_request' }))
    expect(yaml).toContain('if: failure()')
    expect(yaml).toContain('gh issue create')
  })

  it('does not append a failure notification step for agent_managed output', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'agent_managed' }))
    expect(yaml).not.toContain('if: failure()')
  })

  it('includes the task slug in the failure notification title', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'new_issue' }))
    expect(yaml).toContain('githatch-test-task failed')
  })

  it.each([
    { type: 'issue_comment', issueNumber: 42 },
    { type: 'new_issue' },
    { type: 'file', filePath: 'reports/weekly.md' },
    { type: 'pull_request' },
    { type: 'agent_managed' },
  ] as const)('produces parseable YAML for the failure notification step ($type)', (output) => {
    const yaml = generateWorkflowYaml(baseTask(output))
    const doc = parseYaml(yaml) as { jobs: { run: { steps: unknown[] } } }
    expect(doc.jobs.run.steps.length).toBeGreaterThan(0)
  })

  it('quotes file path in git add instruction when path contains spaces', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: 'my reports/weekly.md' }))
    expect(yaml).toContain("git add 'my reports/weekly.md'")
  })

  it('escapes single-quotes in file path in git add/commit instruction', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: "my'notes.md" }))
    expect(yaml).toContain("git add 'my'\\''notes.md'")
    expect(yaml).not.toContain("git add 'my'notes.md'")
  })

  it('escapes single-quotes in directory file path in git add/commit instruction', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: "reports/'bad'/" }))
    expect(yaml).toContain("git add 'reports/'\\''bad'\\''/'")
    expect(yaml).not.toContain("git add 'reports/'bad'/'")
  })

  it('does not expand $ in file path in git add/commit instruction', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: 'notes/$SECRET/out.md' }))
    expect(yaml).toContain("git add 'notes/$SECRET/out.md'")
    expect(yaml).not.toContain('git add "notes/$SECRET/out.md"')
  })

  it('does not expand backtick in file path in git add/commit instruction', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: 'notes/`id`/out.md' }))
    expect(yaml).toContain("git add 'notes/`id`/out.md'")
    expect(yaml).not.toContain('git add "notes/`id`/out.md"')
  })

  it('strips newlines from task name in YAML comment header', () => {
    const config = baseTask({ type: 'new_issue' })
    const yaml = generateWorkflowYaml({ ...config, name: 'My Task\nEvil: injection' })
    const firstLine = yaml.split('\n')[0]
    expect(firstLine).toBe('# Githatch — My Task Evil: injection')
  })

  it('strips embedded newlines from filePath in prompt body to prevent split git commands', () => {
    const yaml = generateWorkflowYaml(baseTask({ type: 'file', filePath: 'reports/\nsub' }))
    // Without the fix the prompt block embeds the path split across lines,
    // producing a garbled shell fragment. The fix normalises [\r\n] to space,
    // keeping the git add command on a single line.
    expect(yaml).toContain("git add 'reports/ sub'")
  })

  it('strips newlines from file path in output_type comment', () => {
    const yaml = generateWorkflowYaml(
      baseTask({ type: 'file', filePath: 'reports/\nevil: injection\n' }),
    )
    // Newline in filePath must not break out of the YAML comment — 'evil: injection'
    // must stay on the same comment line, not appear as a bare YAML key.
    expect(yaml).not.toMatch(/^evil: injection/m)
  })
})

describe('generateWorkflowYaml — schedule YAML escaping', () => {
  it('escapes single quotes in cron schedule to produce valid YAML', () => {
    const yaml = generateWorkflowYaml({
      name: 'Test',
      schedule: "0 9 * * 1'foo",
      provider: 'claude_oauth',
      prompt: 'test',
      outputDestination: { type: 'new_issue' },
    })
    expect(yaml).toContain("cron: '0 9 * * 1''foo'")
  })
})

describe('generateWorkflowYaml — schedule presets', () => {
  const task = (schedule: string): TaskConfig => ({
    name: 'x',
    schedule,
    provider: 'claude_oauth',
    prompt: 'y',
    outputDestination: { type: 'new_issue' },
  })

  it('accepts daily 8am preset', () => {
    const yaml = generateWorkflowYaml(task('0 8 * * *'))
    expect(yaml).toContain("'0 8 * * *'")
  })

  it('accepts every 6 hours preset', () => {
    const yaml = generateWorkflowYaml(task('0 */6 * * *'))
    expect(yaml).toContain("'0 */6 * * *'")
  })
})

describe('generateWorkflowYaml — manual only (no schedule)', () => {
  const manualTask: TaskConfig = {
    name: 'Ad Hoc Report',
    provider: 'claude_oauth',
    prompt: 'Do something.',
    outputDestination: { type: 'new_issue' },
  }

  it('omits the schedule block when schedule is undefined', () => {
    const yaml = generateWorkflowYaml(manualTask)
    expect(yaml).not.toContain('schedule:')
    expect(yaml).not.toContain('cron:')
  })

  it('still includes workflow_dispatch trigger', () => {
    const yaml = generateWorkflowYaml(manualTask)
    expect(yaml).toContain('workflow_dispatch')
  })
})

describe('parseOutputDestination', () => {
  it('parses issue_comment with issue number', () => {
    const yaml = '# githatch:output_type=issue_comment issue=#42\nname: test'
    const dest = parseOutputDestination(yaml)
    expect(dest.type).toBe('issue_comment')
    if (dest.type === 'issue_comment') expect(dest.issueNumber).toBe(42)
  })

  it('parses new_issue', () => {
    const yaml = '# githatch:output_type=new_issue\nname: test'
    expect(parseOutputDestination(yaml)).toEqual({ type: 'new_issue' })
  })

  it('parses file with path', () => {
    const yaml = '# githatch:output_type=file path=reports/weekly.md\nname: test'
    const dest = parseOutputDestination(yaml)
    expect(dest.type).toBe('file')
    if (dest.type === 'file') expect(dest.filePath).toBe('reports/weekly.md')
  })

  it('parses pull_request', () => {
    const yaml = '# githatch:output_type=pull_request\nname: test'
    expect(parseOutputDestination(yaml)).toEqual({ type: 'pull_request' })
  })

  it('parses agent_managed', () => {
    const yaml = '# githatch:output_type=agent_managed\nname: test'
    expect(parseOutputDestination(yaml)).toEqual({ type: 'agent_managed' })
  })

  it('defaults to new_issue when comment is absent', () => {
    expect(parseOutputDestination('name: test')).toEqual({ type: 'new_issue' })
  })

  it('falls back to new_issue when issue_comment annotation has no issue number', () => {
    // Manually edited YAML: type declared but issue=#N is missing
    const yaml = '# githatch:output_type=issue_comment\nname: test'
    expect(parseOutputDestination(yaml)).toEqual({ type: 'new_issue' })
  })

  it('logs a console.warn when issue_comment annotation has no parseable issue number', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      parseOutputDestination('# githatch:output_type=issue_comment\nname: test')
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('issue_comment'))
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('parses file paths containing spaces', () => {
    const yaml = '# githatch:output_type=file path=my report/file.md\nname: test'
    const dest = parseOutputDestination(yaml)
    expect(dest.type).toBe('file')
    if (dest.type === 'file') expect(dest.filePath).toBe('my report/file.md')
  })

  it('falls back to new_issue when file annotation has no path= argument', () => {
    // Manually edited YAML: type declared but path= is missing — silently returning
    // filePath:'' would produce an invalid GitHub URL and broken shell git-add command.
    const yaml = '# githatch:output_type=file\nname: test'
    expect(parseOutputDestination(yaml)).toEqual({ type: 'new_issue' })
  })

  it('logs a console.warn when file annotation has no parseable path', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      parseOutputDestination('# githatch:output_type=file\nname: test')
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('file'))
    } finally {
      warnSpy.mockRestore()
    }
  })
})

describe('parsePromptFromYaml', () => {
  const makeConfig = (overrides: Partial<TaskConfig> = {}): TaskConfig => ({
    name: 'Test Task',
    provider: 'claude_oauth',
    prompt: 'Summarise the repo activity.',
    outputDestination: { type: 'new_issue' },
    ...overrides,
  })

  it('round-trips a multiline prompt', () => {
    const prompt = 'Line one.\nLine two.\nLine three.'
    const yaml = generateWorkflowYaml(makeConfig({ prompt }))
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('round-trips a single-line prompt', () => {
    const prompt = 'Do the thing.'
    const yaml = generateWorkflowYaml(makeConfig({ prompt }))
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('strips the When done instruction from issue_comment output', () => {
    const prompt = 'Check open PRs.'
    const yaml = generateWorkflowYaml(
      makeConfig({ prompt, outputDestination: { type: 'issue_comment', issueNumber: 7 } }),
    )
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('strips the When done instruction from file output', () => {
    const prompt = 'Generate the weekly report.'
    const yaml = generateWorkflowYaml(
      makeConfig({ prompt, outputDestination: { type: 'file', filePath: 'out.md' } }),
    )
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('returns empty string when prompt is missing', () => {
    expect(parsePromptFromYaml('name: test')).toBe('')
  })

  it('preserves user prompt containing the When done marker sequence', () => {
    const prompt = 'Check things.\n\nWhen done, report your findings here.'
    const yaml = generateWorkflowYaml(
      makeConfig({ prompt, outputDestination: { type: 'issue_comment', issueNumber: 42 } }),
    )
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('round-trips agent_managed prompt containing the When done phrase', () => {
    const prompt = 'Check the repo status.\n\nWhen done, tag me on the PR.'
    const yaml = generateWorkflowYaml(
      makeConfig({ prompt, outputDestination: { type: 'agent_managed' } }),
    )
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('does not capture trailing workflow steps after the prompt block', () => {
    const prompt = 'Summarise the activity.\n\nBe thorough.'
    const yaml =
      generateWorkflowYaml(makeConfig({ prompt, outputDestination: { type: 'agent_managed' } })) +
      '      - name: Post-process\n        run: echo done\n'
    expect(parsePromptFromYaml(yaml)).toBe(prompt)
  })

  it('generates block scalar with content indented deeper than the prompt key', () => {
    // GitHub rejects workflow_dispatch if YAML is malformed — content must be
    // indented more than the `prompt:` key (which sits at 10 spaces).
    const prompt = 'Line one.\nLine two.'
    const yaml = generateWorkflowYaml(makeConfig({ prompt }))
    const promptKeyLine = yaml.split('\n').find((l) => l.match(/^ +prompt: \|/))!
    const keyIndent = promptKeyLine.match(/^( +)/)?.[1].length ?? 0
    const contentLines =
      yaml
        .split(`prompt: |\n`)[1]
        ?.split('\n')
        .filter((l) => l.trim().length > 0) ?? []
    const contentIndent = contentLines[0]?.match(/^( +)/)?.[1].length ?? 0
    expect(contentIndent).toBeGreaterThan(keyIndent)
  })
})

describe('parseProvider', () => {
  it('returns claude_oauth when comment is absent', () => {
    expect(parseProvider('name: test')).toBe('claude_oauth')
  })

  it('parses claude_oauth', () => {
    expect(parseProvider('# githatch:provider=claude_oauth\nname: test')).toBe('claude_oauth')
  })

  it('parses codex', () => {
    expect(parseProvider('# githatch:provider=codex\nname: test')).toBe('codex')
  })

  it('parses synthetic', () => {
    expect(parseProvider('# githatch:provider=synthetic\nname: test')).toBe('synthetic')
  })

  it('defaults unknown value to claude_oauth', () => {
    expect(parseProvider('# githatch:provider=unknown\nname: test')).toBe('claude_oauth')
  })
})

describe('generateWorkflowYaml — Codex provider', () => {
  const base: TaskConfig = {
    name: 'Daily Sprint',
    schedule: '0 2 * * *',
    provider: 'codex',
    prompt: 'Review open issues and raise PRs.',
    outputDestination: { type: 'agent_managed' },
  }

  it('uses openai/codex-action', () => {
    expect(generateWorkflowYaml(base)).toContain('openai/codex-action')
  })

  it('uses OPENAI_API_KEY secret', () => {
    expect(generateWorkflowYaml(base)).toContain('OPENAI_API_KEY')
  })

  it('sets danger-full-access sandbox', () => {
    expect(generateWorkflowYaml(base)).toContain('danger-full-access')
  })

  it('does not include Claude-specific keys', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).not.toContain('claude-code-action')
    expect(yaml).not.toContain('CLAUDE_CODE_OAUTH_TOKEN')
    expect(yaml).not.toContain('allowedTools')
  })

  it('embeds provider comment for round-trip', () => {
    expect(generateWorkflowYaml(base)).toContain('# githatch:provider=codex')
  })

  it('pins codex-action to a commit SHA, not a floating tag', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toMatch(/uses: openai\/codex-action@[0-9a-f]{40} # v\d+/)
  })

  it('round-trips provider via taskConfigFromYaml', () => {
    const yaml = generateWorkflowYaml(base)
    const parsed = taskConfigFromYaml(base.name, base.schedule, yaml)
    expect(parsed.provider).toBe('codex')
  })
})

describe('generateWorkflowYaml — Synthetic provider', () => {
  const base: TaskConfig = {
    name: 'Daily Sprint',
    schedule: '0 2 * * *',
    provider: 'synthetic',
    prompt: 'Review open issues and raise PRs.',
    outputDestination: { type: 'agent_managed' },
  }

  it('uses openai/codex-action with Synthetic base URL', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toContain('openai/codex-action')
    expect(yaml).toContain('https://api.synthetic.new/openai/v1')
  })

  it('uses SYNTHETIC_API_KEY secret', () => {
    expect(generateWorkflowYaml(base)).toContain('SYNTHETIC_API_KEY')
  })

  it('sets kimi-k2.6 model', () => {
    expect(generateWorkflowYaml(base)).toContain('kimi-k2.6')
  })

  it('sets danger-full-access sandbox', () => {
    expect(generateWorkflowYaml(base)).toContain('danger-full-access')
  })

  it('does not include Claude-specific keys', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).not.toContain('claude-code-action')
    expect(yaml).not.toContain('CLAUDE_CODE_OAUTH_TOKEN')
  })

  it('embeds provider comment for round-trip', () => {
    expect(generateWorkflowYaml(base)).toContain('# githatch:provider=synthetic')
  })

  it('pins codex-action to a commit SHA, not a floating tag', () => {
    const yaml = generateWorkflowYaml(base)
    expect(yaml).toMatch(/uses: openai\/codex-action@[0-9a-f]{40} # v\d+/)
  })

  it('round-trips provider via taskConfigFromYaml', () => {
    const yaml = generateWorkflowYaml(base)
    const parsed = taskConfigFromYaml(base.name, base.schedule, yaml)
    expect(parsed.provider).toBe('synthetic')
  })

  it('round-trips prompt via parsePromptFromYaml', () => {
    const yaml = generateWorkflowYaml(base)
    expect(parsePromptFromYaml(yaml)).toBe(base.prompt)
  })
})

describe('taskConfigFromYaml', () => {
  it('reconstructs a full config from generated YAML', () => {
    const original: TaskConfig = {
      name: 'Weekly Report',
      schedule: '0 8 * * 1',
      provider: 'claude_oauth',
      prompt: 'Write the weekly report.',
      outputDestination: { type: 'file', filePath: 'reports/week.md' },
    }
    const yaml = generateWorkflowYaml(original)
    const parsed = taskConfigFromYaml(original.name, original.schedule, yaml)

    expect(parsed.name).toBe(original.name)
    expect(parsed.schedule).toBe(original.schedule)
    expect(parsed.prompt).toBe(original.prompt)
    expect(parsed.outputDestination).toEqual(original.outputDestination)
  })

  it('handles agent_managed output type with no schedule', () => {
    const original: TaskConfig = {
      name: 'Senior Engineer',
      provider: 'claude_oauth',
      prompt: 'Pick up open tickets and raise PRs.',
      outputDestination: { type: 'agent_managed' },
    }
    const yaml = generateWorkflowYaml(original)
    const parsed = taskConfigFromYaml(original.name, undefined, yaml)

    expect(parsed.outputDestination.type).toBe('agent_managed')
    expect(parsed.schedule).toBeUndefined()
  })

  it('handles issue_comment output type', () => {
    const original: TaskConfig = {
      name: 'Daily Standup',
      provider: 'claude_oauth',
      prompt: 'Post the standup update.',
      outputDestination: { type: 'issue_comment', issueNumber: 99 },
    }
    const yaml = generateWorkflowYaml(original)
    const parsed = taskConfigFromYaml(original.name, undefined, yaml)

    expect(parsed.outputDestination).toEqual({ type: 'issue_comment', issueNumber: 99 })
  })
})

describe('PROVIDER_MODELS', () => {
  it('includes claude-opus-4-8 (not the retired 4-7) for claude_oauth', () => {
    const values = PROVIDER_MODELS.claude_oauth.map((m) => m.value)
    expect(values).toContain('claude-opus-4-8')
    expect(values).not.toContain('claude-opus-4-7')
  })
})

describe('generateWorkflowYaml — weekday schedule', () => {
  it('accepts weekday-only 8am preset (0 8 * * 1-5)', () => {
    const yaml = generateWorkflowYaml({
      name: 'x',
      schedule: '0 8 * * 1-5',
      provider: 'claude_oauth',
      prompt: 'y',
      outputDestination: { type: 'new_issue' },
    })
    expect(yaml).toContain("'0 8 * * 1-5'")
  })
})

describe('generateWorkflowYaml — model newline injection prevention', () => {
  it('strips newlines from model string in claude_oauth --model flag', () => {
    const yaml = generateWorkflowYaml({
      name: 'Test',
      provider: 'claude_oauth',
      model: 'claude-opus-4\nmalicious: true',
      prompt: 'Do something.',
      outputDestination: { type: 'new_issue' },
    })
    expect(yaml).not.toContain('\nmalicious: true')
    expect(yaml).toContain('claude-opus-4 malicious: true')
  })

  it('strips newlines from model string in githatch:model comment', () => {
    const yaml = generateWorkflowYaml({
      name: 'Test',
      provider: 'claude_oauth',
      model: 'claude-opus-4\ninjected: true',
      prompt: 'Do something.',
      outputDestination: { type: 'new_issue' },
    })
    expect(yaml).not.toContain('\ninjected: true')
  })

  it('strips newlines from model string in codex provider model line', () => {
    const yaml = generateWorkflowYaml({
      name: 'Test',
      provider: 'codex',
      model: 'gpt-4o\nextra: field',
      prompt: 'Do something.',
      outputDestination: { type: 'new_issue' },
    })
    expect(yaml).not.toContain('\nextra: field')
    expect(yaml).toContain('gpt-4o extra: field')
  })

  it('strips newlines from model string in synthetic provider model line', () => {
    const yaml = generateWorkflowYaml({
      name: 'Test',
      provider: 'synthetic',
      model: 'kimi-k2.6\nbad: payload',
      prompt: 'Do something.',
      outputDestination: { type: 'new_issue' },
    })
    expect(yaml).not.toContain('\nbad: payload')
    expect(yaml).toContain('kimi-k2.6 bad: payload')
  })
})
