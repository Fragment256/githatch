import { parseOutputDestination, parsePromptFromYaml } from './yamlGenerator'
import type { OutputDestination } from './yamlGenerator'

const API = 'https://api.github.com'

function parseNextUrl(linkHeader: string | null): string | null {
  if (!linkHeader) return null
  const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/)
  return match ? match[1] : null
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

export interface GithatchTask {
  slug: string
  displayName: string
  schedule: string
  workflowId: number | undefined
  path: string
  enabled: boolean
  outputDestination: OutputDestination
  prompt: string
  /** Set to true for locally-added tasks not yet confirmed by a server fetch. */
  isOptimistic?: boolean
}

export interface RunOutput {
  type: 'issue' | 'comment' | 'pr' | 'file_link'
  title?: string
  body?: string
  htmlUrl: string
  createdAt?: string
}

export interface WorkflowRun {
  id: number
  status: string
  conclusion: string | null
  createdAt: string
  updatedAt?: string
  runStartedAt?: string
  htmlUrl: string
  headSha?: string
}

export interface TaskParams {
  token: string
  owner: string
  repo: string
}

export interface WorkflowParams extends TaskParams {
  workflowId: number
  defaultBranch: string
}

export function parseGithatchYaml(
  yaml: string,
  slug: string,
  workflowId: number | undefined,
  enabled = true,
): GithatchTask {
  const nameMatch = yaml.match(/^# Githatch — (.+)$/m)
  const displayName = nameMatch ? nameMatch[1].trim() : slug

  const cronMatch = yaml.match(/^ {4}- cron: '([^']+)'/m)
  const schedule = cronMatch ? cronMatch[1] : ''

  return {
    slug,
    displayName,
    schedule,
    workflowId,
    path: `.github/workflows/githatch-${slug}.yml`,
    enabled,
    outputDestination: parseOutputDestination(yaml),
    prompt: parsePromptFromYaml(yaml),
  }
}

async function fetchAllActionWorkflows(
  owner: string,
  repo: string,
  headers: HeadersInit,
): Promise<Array<{ id: number; path: string; state: string }>> {
  const all: Array<{ id: number; path: string; state: string }> = []
  let page = 1
  while (true) {
    const res = await fetch(
      `${API}/repos/${owner}/${repo}/actions/workflows?per_page=100&page=${page}`,
      { headers },
    )
    if (!res.ok) throw new Error(`Failed to list actions workflows: ${res.status}`)
    const { workflows, total_count } = (await res.json()) as {
      workflows: Array<{ id: number; path: string; state: string }>
      total_count?: number
    }
    all.push(...workflows)
    if (workflows.length < 100 || (total_count !== undefined && all.length >= total_count)) break
    page++
  }
  return all
}

export async function listGithatchTasks(params: TaskParams): Promise<GithatchTask[]> {
  const { token, owner, repo } = params
  const headers = authHeaders(token)

  const contentsRes = await fetch(`${API}/repos/${owner}/${repo}/contents/.github/workflows`, {
    headers,
  })
  if (contentsRes.status === 404) return []
  if (!contentsRes.ok) {
    throw new Error(`Failed to list workflow files: ${contentsRes.status}`)
  }
  const contentsData = (await contentsRes.json()) as unknown
  if (!Array.isArray(contentsData)) return []
  const files = contentsData as Array<{ name: string; path: string }>
  const githatchFiles = files.filter(
    (f) =>
      f.name.startsWith('githatch-') &&
      !f.name.startsWith('githatch-tool-') &&
      f.name.endsWith('.yml'),
  )

  if (githatchFiles.length === 0) return []

  const workflows = await fetchAllActionWorkflows(owner, repo, headers)
  const workflowIdByPath = new Map(workflows.map((w) => [w.path, w.id]))
  const workflowStateByPath = new Map(workflows.map((w) => [w.path, w.state]))

  const settled = await Promise.allSettled(
    githatchFiles.map(async (file) => {
      const slug = file.name.replace(/^githatch-/, '').replace(/\.yml$/, '')
      const workflowId = workflowIdByPath.get(file.path)
      // Actions API may not have indexed a file that just appeared in Contents API; skip until sync.
      if (workflowId === undefined) return null
      const state = workflowStateByPath.get(file.path) ?? 'active'
      const enabled = state === 'active'

      const fileRes = await fetch(`${API}/repos/${owner}/${repo}/contents/${file.path}`, {
        headers,
      })
      if (!fileRes.ok) {
        if (fileRes.status === 404) return null
        throw new Error(`Failed to fetch workflow file ${file.name}: ${fileRes.status}`)
      }
      const { content } = (await fileRes.json()) as { content: string | null }
      if (content == null) return null // file >1 MB; skip rather than failing all tasks
      const binary = atob(content.replace(/\s/g, ''))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const yaml = new TextDecoder('utf-8').decode(bytes)

      return parseGithatchYaml(yaml, slug, workflowId, enabled)
    }),
  )

  const results = settled.map((r) => (r.status === 'fulfilled' ? r.value : null))
  return results.filter((t): t is GithatchTask => t !== null)
}

export function patchScheduleInYaml(yaml: string, schedule: string | undefined): string {
  const re = /\non:[\s\S]*?\n+permissions:/
  if (!re.test(yaml)) {
    throw new Error(
      'Could not locate on:/permissions: block in workflow YAML — schedule not updated',
    )
  }
  const safeCron = schedule?.replace(/'/g, "''")
  const onBlock = safeCron
    ? `on:\n  schedule:\n    - cron: '${safeCron}'\n  workflow_dispatch:`
    : `on:\n  workflow_dispatch:`
  return yaml.replace(re, `\n${onBlock}\n\npermissions:`)
}

export async function updateWorkflowSchedule(params: {
  token: string
  owner: string
  repo: string
  task: GithatchTask
  schedule: string | undefined
}): Promise<void> {
  const { token, owner, repo, task, schedule } = params
  const headers = authHeaders(token)
  const url = `${API}/repos/${owner}/${repo}/contents/${task.path}`

  const getRes = await fetch(url, { headers })
  if (!getRes.ok) throw new Error(`Failed to fetch workflow: ${getRes.status}`)
  const { content: encoded, sha } = (await getRes.json()) as { content: string | null; sha: string }
  if (!sha) throw new Error(`Missing sha in GitHub response for ${task.path}`)
  if (encoded == null)
    throw new Error(`Workflow file ${task.path} is too large to fetch via Contents API (>1 MB)`)
  const binary = atob(encoded.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const currentYaml = new TextDecoder('utf-8').decode(bytes)

  const updatedYaml = patchScheduleInYaml(currentYaml, schedule)
  const updatedBytes = new TextEncoder().encode(updatedYaml)
  let updatedBinaryStr = ''
  for (let i = 0; i < updatedBytes.length; i++)
    updatedBinaryStr += String.fromCharCode(updatedBytes[i])
  const updatedContent = btoa(updatedBinaryStr)

  const putRes = await fetch(url, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: schedule
        ? `chore: set schedule for ${task.slug}`
        : `chore: remove schedule for ${task.slug}`,
      content: updatedContent,
      sha,
    }),
  })
  if (!putRes.ok) throw new Error(`Failed to update schedule: ${putRes.status}`)
}

export async function triggerWorkflow(params: WorkflowParams): Promise<void> {
  const { token, owner, repo, workflowId, defaultBranch } = params
  const res = await fetch(
    `${API}/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`,
    {
      method: 'POST',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: defaultBranch }),
    },
  )
  if (!res.ok) {
    throw new Error(`Failed to trigger workflow: ${res.status}`)
  }
}

export async function enableWorkflow(params: WorkflowParams): Promise<void> {
  const { token, owner, repo, workflowId } = params
  const res = await fetch(`${API}/repos/${owner}/${repo}/actions/workflows/${workflowId}/enable`, {
    method: 'PUT',
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(`Failed to enable workflow: ${res.status}`)
  }
}

export async function disableWorkflow(params: WorkflowParams): Promise<void> {
  const { token, owner, repo, workflowId } = params
  const res = await fetch(`${API}/repos/${owner}/${repo}/actions/workflows/${workflowId}/disable`, {
    method: 'PUT',
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(`Failed to disable workflow: ${res.status}`)
  }
}

type BotIssueItem = {
  number: number
  title: string
  body: string | null
  html_url: string
  created_at: string
  pull_request?: object
}

async function findBotIssue(
  owner: string,
  repo: string,
  headers: HeadersInit,
  since: string,
  predicate: (item: BotIssueItem) => boolean,
): Promise<BotIssueItem | undefined> {
  let url: string | null =
    `${API}/repos/${owner}/${repo}/issues?creator=github-actions%5Bbot%5D&since=${encodeURIComponent(since)}&per_page=100&sort=created&direction=asc&state=all`
  let match: BotIssueItem | undefined
  while (url && !match) {
    const res: Response = await fetch(url, { headers })
    if (!res.ok) throw new Error(`GitHub API error ${res.status}`)
    const items = (await res.json()) as BotIssueItem[]
    // `since` filters by updated_at, not created_at — exclude pre-existing items that were recently updated
    match = items.filter((i) => i.created_at >= since).find(predicate)
    url = match ? null : parseNextUrl(res.headers.get('Link'))
  }
  return match
}

type BotCommentItem = {
  id: number
  body: string
  html_url: string
  created_at: string
  user: { login: string } | null
}

async function findBotComment(
  owner: string,
  repo: string,
  issueNumber: number,
  headers: HeadersInit,
  since: string,
  predicate: (item: BotCommentItem) => boolean,
): Promise<BotCommentItem | undefined> {
  let url: string | null =
    `${API}/repos/${owner}/${repo}/issues/${issueNumber}/comments?since=${encodeURIComponent(since)}&per_page=100&direction=asc`
  let match: BotCommentItem | undefined
  while (url && !match) {
    const res: Response = await fetch(url, { headers })
    if (!res.ok) throw new Error(`GitHub API error ${res.status}`)
    const comments = (await res.json()) as BotCommentItem[]
    // `since` filters by updated_at, not created_at — exclude pre-existing comments recently touched
    match = comments.filter((c) => c.created_at >= since).find(predicate)
    url = match ? null : parseNextUrl(res.headers.get('Link'))
  }
  return match
}

export async function fetchRunOutput(params: {
  token: string
  owner: string
  repo: string
  run: WorkflowRun
  outputDestination: OutputDestination
  defaultBranch?: string
}): Promise<RunOutput | null> {
  const { token, owner, repo, run, outputDestination, defaultBranch } = params
  const headers = authHeaders(token)

  if (outputDestination.type === 'file') {
    const { filePath } = outputDestination
    if (defaultBranch == null) throw new Error('defaultBranch is required for file output type')
    const ref = defaultBranch
    const isDir = filePath.endsWith('/')
    const treeOrBlob = isDir ? 'tree' : 'blob'
    const urlPath = (isDir ? filePath.slice(0, -1) : filePath)
      .split('/')
      .map(encodeURIComponent)
      .join('/')
    return {
      type: 'file_link',
      title: filePath,
      htmlUrl: `https://github.com/${owner}/${repo}/${treeOrBlob}/${ref}/${urlPath}`,
    }
  }

  if (outputDestination.type === 'pull_request') {
    const pr = await findBotIssue(
      owner,
      repo,
      headers,
      run.createdAt,
      (item) => !!item.pull_request,
    )
    if (!pr) return null
    return {
      type: 'pr',
      title: `#${pr.number} ${pr.title}`,
      body: pr.body ?? undefined,
      htmlUrl: pr.html_url,
      createdAt: pr.created_at,
    }
  }

  if (outputDestination.type === 'new_issue') {
    const issue = await findBotIssue(owner, repo, headers, run.createdAt, (i) => !i.pull_request)
    if (!issue) return null
    return {
      type: 'issue',
      title: issue.title,
      body: issue.body ?? '',
      htmlUrl: issue.html_url,
      createdAt: issue.created_at,
    }
  }

  if (outputDestination.type === 'issue_comment') {
    const { issueNumber } = outputDestination
    const botComment = await findBotComment(
      owner,
      repo,
      issueNumber,
      headers,
      run.createdAt,
      (c) => c.user?.login === 'github-actions[bot]',
    )
    if (!botComment) return null
    return {
      type: 'comment',
      body: botComment.body,
      htmlUrl: botComment.html_url,
      createdAt: botComment.created_at,
    }
  }

  return null
}

/**
 * Looks up the artifact created by the generated workflow's "Notify on failure" step
 * (`if: failure()` — see yamlGenerator.ts's buildFailureNotifyStep), which always
 * comments on the tracking issue for `issue_comment` destinations, or opens a plain
 * issue (titled "⚠️ ...") for every other non-`agent_managed` destination.
 */
export async function fetchFailureNotification(params: {
  token: string
  owner: string
  repo: string
  run: WorkflowRun
  outputDestination: OutputDestination
  slug: string
}): Promise<RunOutput | null> {
  const { token, owner, repo, run, outputDestination, slug } = params
  if (outputDestination.type === 'agent_managed') return null
  const headers = authHeaders(token)
  const marker = `⚠️ githatch-${slug} failed`

  if (outputDestination.type === 'issue_comment') {
    const comment = await findBotComment(
      owner,
      repo,
      outputDestination.issueNumber,
      headers,
      run.createdAt,
      (c) => c.user?.login === 'github-actions[bot]' && c.body.startsWith(marker),
    )
    if (!comment) return null
    return {
      type: 'comment',
      body: comment.body,
      htmlUrl: comment.html_url,
      createdAt: comment.created_at,
    }
  }

  const issue = await findBotIssue(
    owner,
    repo,
    headers,
    run.createdAt,
    (i) => !i.pull_request && i.title === marker,
  )
  if (!issue) return null
  return {
    type: 'issue',
    title: issue.title,
    body: issue.body ?? '',
    htmlUrl: issue.html_url,
    createdAt: issue.created_at,
  }
}

export interface WorkflowRunsResult {
  runs: WorkflowRun[]
  totalCount: number
}

export async function getWorkflowRuns(
  params: WorkflowParams & { perPage?: number },
): Promise<WorkflowRunsResult> {
  const { token, owner, repo, workflowId, defaultBranch, perPage = 20 } = params
  const res = await fetch(
    `${API}/repos/${owner}/${repo}/actions/workflows/${workflowId}/runs?branch=${encodeURIComponent(defaultBranch)}&per_page=${perPage}`,
    { headers: authHeaders(token) },
  )
  if (!res.ok) {
    throw new Error(`Failed to fetch workflow runs: ${res.status}`)
  }
  const data = (await res.json()) as {
    total_count: number
    workflow_runs: Array<{
      id: number
      status: string
      conclusion: string | null
      created_at: string
      updated_at?: string
      run_started_at?: string
      html_url: string
      head_sha: string
    }>
  }
  return {
    runs: data.workflow_runs.map((r) => ({
      id: r.id,
      status: r.status,
      conclusion: r.conclusion,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      runStartedAt: r.run_started_at,
      htmlUrl: r.html_url,
      headSha: r.head_sha,
    })),
    totalCount: data.total_count,
  }
}
