import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'

vi.mock('@/hooks/useAuth')
vi.mock('@/hooks/useRepo')
vi.mock('@/hooks/useTasks')
vi.mock('@/lib/config', () => ({
  GITHUB_CLIENT_ID: 'test-client-id',
  getRedirectUri: () => 'http://localhost:5173/',
}))
vi.mock('@/lib/github', () => ({
  upsertWorkflowFile: vi.fn(),
  deleteWorkflowFile: vi.fn(),
  fetchFileContent: vi.fn(),
  listRepoSecrets: vi.fn().mockResolvedValue([]),
  getRecentCommits: vi.fn().mockResolvedValue([]),
  getRecentPRs: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/components/SecretsView', () => ({
  SecretsView: ({ onDone }: { onDone: () => void }) => (
    <div>
      <span>SecretsView</span>
      <button onClick={onDone}>Done</button>
    </div>
  ),
}))

import { useAuth } from '@/hooks/useAuth'
import { useRepo } from '@/hooks/useRepo'
import { useTasks } from '@/hooks/useTasks'
import * as github from '@/lib/github'
import type { GithatchTask } from '@/lib/workflows'
const mockUseAuth = vi.mocked(useAuth)
const mockUseRepo = vi.mocked(useRepo)
const mockUseTasks = vi.mocked(useTasks)

const mockLogin = vi.fn()
const mockLogout = vi.fn()
const mockSetActiveRepo = vi.fn()
const mockLoad = vi.fn()
const mockAddTask = vi.fn()

const defaultRepoState = {
  repos: [],
  reposLoading: false,
  reposError: null,
  activeRepo: null,
  setActiveRepo: mockSetActiveRepo,
}

const ACTIVE_REPO = {
  id: 1,
  name: 'my-repo',
  full_name: 'testuser/my-repo',
  private: false,
  permissions: { push: true, pull: true, admin: false },
  default_branch: 'main',
}

const OTHER_REPO = {
  id: 2,
  name: 'other-repo',
  full_name: 'testuser/other-repo',
  private: false,
  permissions: { push: true, pull: true, admin: false },
  default_branch: 'main',
}

const defaultTasksState = {
  tasks: [],
  loading: false,
  error: null,
  load: mockLoad,
  addTask: mockAddTask,
}

const AUTHED_USER = {
  id: 1,
  login: 'testuser',
  avatar_url: 'https://github.com/avatar.png',
  name: 'Test',
}

const authWithRepo = () => {
  mockUseAuth.mockReturnValue({
    token: 'gho_test_token',
    user: AUTHED_USER,
    loading: false,
    error: null,
    login: mockLogin,
    logout: mockLogout,
  })
  mockUseRepo.mockReturnValue({ ...defaultRepoState, activeRepo: ACTIVE_REPO })
  mockUseTasks.mockReturnValue(defaultTasksState)
}

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

describe('App — unauthenticated', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({
      token: null,
      user: null,
      loading: false,
      error: null,
      login: mockLogin,
      logout: mockLogout,
    })
    mockUseRepo.mockReturnValue(defaultRepoState)
    mockUseTasks.mockReturnValue(defaultTasksState)
  })

  it('shows the landing hero heading', () => {
    render(<App />, { wrapper })
    expect(screen.getByRole('heading', { name: /agent runtime/i })).toBeInTheDocument()
  })

  it('shows the login buttons', () => {
    render(<App />, { wrapper })
    expect(screen.getAllByRole('button', { name: /login with github/i }).length).toBeGreaterThan(0)
  })
})

describe('App — authenticated, no repo selected', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({
      token: 'gho_test_token',
      user: { id: 1, login: 'testuser', avatar_url: 'https://github.com/avatar.png', name: 'Test' },
      loading: false,
      error: null,
      login: mockLogin,
      logout: mockLogout,
    })
    mockUseRepo.mockReturnValue({
      ...defaultRepoState,
      repos: [ACTIVE_REPO],
    })
    mockUseTasks.mockReturnValue(defaultTasksState)
  })

  it('shows the repo picker', () => {
    render(<App />, { wrapper })
    expect(screen.getByLabelText(/active repository/i)).toBeInTheDocument()
  })

  it('lists available repos in the picker', () => {
    render(<App />, { wrapper })
    fireEvent.focus(screen.getByLabelText(/active repository/i))
    expect(screen.getByRole('option', { name: 'testuser/my-repo' })).toBeInTheDocument()
  })
})

describe('App — authenticated, repo selected', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({
      token: 'gho_test_token',
      user: { id: 1, login: 'testuser', avatar_url: 'https://github.com/avatar.png', name: 'Test' },
      loading: false,
      error: null,
      login: mockLogin,
      logout: mockLogout,
    })
    mockUseRepo.mockReturnValue({ ...defaultRepoState, activeRepo: ACTIVE_REPO })
    mockUseTasks.mockReturnValue(defaultTasksState)
    vi.mocked(github.listRepoSecrets).mockResolvedValue([])
  })

  it('shows the active repo name in the header', () => {
    render(<App />, { wrapper })
    expect(screen.getAllByText('my-repo').length).toBeGreaterThan(0)
  })

  it('shows a switch repository button', () => {
    render(<App />, { wrapper })
    expect(screen.getByRole('button', { name: /switch repo/i })).toBeInTheDocument()
  })
})

describe('App — error state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseAuth.mockReturnValue({
      token: null,
      user: null,
      loading: false,
      error: 'Login failed: invalid state parameter.',
      login: mockLogin,
      logout: mockLogout,
    })
    mockUseRepo.mockReturnValue(defaultRepoState)
    mockUseTasks.mockReturnValue(defaultTasksState)
  })

  it('shows the error message', () => {
    render(<App />, { wrapper })
    expect(screen.getByText(/login failed/i)).toBeInTheDocument()
  })
})

describe('App — view navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authWithRepo()
    vi.mocked(github.listRepoSecrets).mockResolvedValue([])
  })

  it('shows tasks view by default', () => {
    render(<App />, { wrapper })
    const tasksTab = screen.getByRole('button', { name: /^tasks$/i })
    expect(tasksTab.className).toContain('bg-black')
  })

  it('navigates to About page', () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /about/i }))
    expect(screen.getByRole('heading', { name: /why/i })).toBeInTheDocument()
  })

  it('navigates to new-task view when + New task toolbar button is clicked', () => {
    render(<App />, { wrapper })
    const newTaskBtns = screen.getAllByRole('button', { name: /\+ new task/i })
    fireEvent.click(newTaskBtns[0])
    expect(screen.getByText(/start from template/i)).toBeInTheDocument()
  })

  it('navigates back from new-task to tasks with back button', () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.click(screen.getByRole('button', { name: /← back/i }))
    expect(screen.getAllByRole('button', { name: /\+ new task/i }).length).toBeGreaterThan(0)
  })

  it('navigates to token-setup (secrets) view', async () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /secrets/i }))
    await waitFor(() => expect(screen.getByText('SecretsView')).toBeInTheDocument())
  })

  it('returns from secrets view to tasks when SecretsView calls onDone', async () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /secrets/i }))
    await waitFor(() => screen.getByText('SecretsView'))
    fireEvent.click(screen.getByRole('button', { name: /done/i }))
    expect(screen.getAllByRole('button', { name: /\+ new task/i }).length).toBeGreaterThan(0)
  })

  it('treats a non-Claude provider secret as a configured agent token', async () => {
    vi.mocked(github.listRepoSecrets).mockResolvedValueOnce(['OPENAI_API_KEY'])
    render(<App />, { wrapper })
    await waitFor(() => expect(screen.queryByText(/checking/i)).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /set up token/i })).not.toBeInTheDocument()
  })

  it('re-checks secretStatus after SecretsView calls onDone', async () => {
    const listRepoSecrets = vi.mocked(github.listRepoSecrets)
    listRepoSecrets.mockResolvedValueOnce([]).mockResolvedValueOnce(['CLAUDE_CODE_OAUTH_TOKEN'])
    render(<App />, { wrapper })
    await waitFor(() => expect(listRepoSecrets).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /secrets/i }))
    await waitFor(() => screen.getByText('SecretsView'))
    fireEvent.click(screen.getByRole('button', { name: /done/i }))
    await waitFor(() => expect(listRepoSecrets).toHaveBeenCalledTimes(2))
  })

  it('shows tools tab when Tools is clicked', () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /^tools$/i }))
    const toolsTab = screen.getByRole('button', { name: /^tools$/i })
    expect(toolsTab.className).toContain('bg-black')
  })

  it('shows activity tab when Activity is clicked', () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /^activity$/i }))
    const activityTab = screen.getByRole('button', { name: /^activity$/i })
    expect(activityTab.className).toContain('bg-black')
  })

  it('toggles theme when Dark/Light button is clicked', () => {
    render(<App />, { wrapper })
    const themeBtn = screen.getByRole('button', { name: /switch to dark mode/i })
    fireEvent.click(themeBtn)
    expect(screen.getByRole('button', { name: /switch to light mode/i })).toBeInTheDocument()
  })

  it('calls logout and clears repo on logout', () => {
    const logout = vi.fn()
    mockUseAuth.mockReturnValue({
      token: 'gho_test_token',
      user: AUTHED_USER,
      loading: false,
      error: null,
      login: mockLogin,
      logout,
    })
    render(<App />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: /logout/i }))
    expect(logout).toHaveBeenCalledOnce()
    expect(mockSetActiveRepo).toHaveBeenCalledWith(null)
  })

  it('resets navigation to task list when the user logs out from the new-task form', () => {
    authWithRepo()
    render(<App />, { wrapper })
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    expect(screen.getByText(/start from template/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /logout/i }))
    expect(screen.queryByText(/start from template/i)).not.toBeInTheDocument()
  })

  it('cancels an in-flight edit fetch when the user clicks switch repo', async () => {
    // User clicks Edit → slow YAML fetch starts → user clicks Switch repo → fetch resolves
    // After selecting a new repo, the stale edit form must NOT be shown
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })

    let resolveYaml: (yaml: string) => void = () => {}
    vi.mocked(github.fetchFileContent).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveYaml = resolve
      }),
    )

    const { rerender } = render(<App />, { wrapper })

    // Click Edit — slow fetch; view stays 'tasks', Switch repo button is visible
    const editBtn = await screen.findByRole('button', { name: /edit/i })
    fireEvent.click(editBtn)

    // Switch repo while fetch is in flight
    fireEvent.click(screen.getByRole('button', { name: /switch repo/i }))

    // Now resolve the stale YAML fetch
    await act(async () => {
      resolveYaml(
        'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
      )
    })

    // Simulate the user selecting a new (other) repo
    mockUseRepo.mockReturnValue({ ...defaultRepoState, activeRepo: OTHER_REPO })
    rerender(<App />)

    // The edit form must NOT have appeared — stale fetch was cancelled
    expect(screen.queryByRole('button', { name: /← back/i })).not.toBeInTheDocument()
    // We should be in tasks view (toolbar visible)
    expect(screen.getByRole('button', { name: /^tasks$/i })).toBeInTheDocument()
  })

  it('cancels an in-flight edit fetch when the user clicks the Secrets button', async () => {
    // Regression: Secrets button called setView('token-setup') without incrementing
    // editLoadRequestId, so a slow fetch could snap the user back to the edit form.
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })

    let resolveYaml: (yaml: string) => void = () => {}
    vi.mocked(github.fetchFileContent).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveYaml = resolve
      }),
    )

    render(<App />, { wrapper })

    // Click Edit — slow fetch; toolbar still visible
    const editBtn = await screen.findByRole('button', { name: /edit/i })
    fireEvent.click(editBtn)

    // Click Secrets while fetch is in flight
    fireEvent.click(screen.getByRole('button', { name: /^secrets$/i }))
    await waitFor(() => expect(screen.getByText('SecretsView')).toBeInTheDocument())

    // Resolve the stale YAML fetch
    await act(async () => {
      resolveYaml(
        'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
      )
    })

    // Must remain on SecretsView — edit form must NOT have appeared
    expect(screen.getByText('SecretsView')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
  })

  it('cancels an in-flight edit fetch when the user clicks + New task', async () => {
    // Regression: + New task button called setView('new-task') without incrementing
    // editLoadRequestId, so a slow fetch could snap the user from new-task to edit-task.
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })

    let resolveYaml: (yaml: string) => void = () => {}
    vi.mocked(github.fetchFileContent).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveYaml = resolve
      }),
    )

    render(<App />, { wrapper })

    // Click Edit — slow fetch; toolbar still visible
    const editBtn = await screen.findByRole('button', { name: /edit/i })
    fireEvent.click(editBtn)

    // Click + New task while fetch is in flight
    fireEvent.click(screen.getByRole('button', { name: /\+ new task/i }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /create task/i })).toBeInTheDocument(),
    )

    // Resolve the stale YAML fetch
    await act(async () => {
      resolveYaml(
        'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
      )
    })

    // Must remain on new-task form — stale edit must not have snapped user back
    expect(screen.getByRole('button', { name: /create task/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument()
  })

  it('ignores a stale secret-status response that resolves after the repo changes', async () => {
    let resolveStale: (names: string[]) => void = () => {}
    const stale = new Promise<string[]>((resolve) => {
      resolveStale = resolve
    })
    vi.mocked(github.listRepoSecrets).mockReturnValueOnce(stale)
    vi.mocked(github.listRepoSecrets).mockResolvedValueOnce(['CLAUDE_CODE_OAUTH_TOKEN'])

    mockUseRepo.mockReturnValue({ ...defaultRepoState, activeRepo: ACTIVE_REPO })
    const { rerender } = render(<App />, { wrapper })

    mockUseRepo.mockReturnValue({ ...defaultRepoState, activeRepo: OTHER_REPO })
    rerender(<App />)

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /set up token/i })).not.toBeInTheDocument(),
    )

    await act(async () => {
      resolveStale([])
    })

    expect(screen.queryByRole('button', { name: /set up token/i })).not.toBeInTheDocument()
  })
})

describe('App — task form submission', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authWithRepo()
    vi.mocked(github.listRepoSecrets).mockResolvedValue([])
    vi.mocked(github.upsertWorkflowFile).mockResolvedValue(undefined)
  })

  it('shows new-task form with TemplatePicker', () => {
    render(<App />, { wrapper })
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    expect(screen.getByText(/start from template/i)).toBeInTheDocument()
  })

  it('logo button click from new-task view after duplicate clears duplicatingConfig so next New task is blank', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      "# Githatch — Daily Digest\n# githatch:output_type=new_issue\n# githatch:provider=claude\nname: githatch-daily-digest\n\non:\n  schedule:\n    - cron: '0 9 * * *'\n  workflow_dispatch:\n\npermissions:\n  contents: write\n  issues: write\n  id-token: write\n\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: 'Summarize.'\n",
    )

    render(<App />, { wrapper })

    // Trigger duplicate — sets duplicatingConfig.name = 'Daily Digest Copy'
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })
    fireEvent.click(duplicateBtn)

    // Wait for new-task form with pre-filled name
    await waitFor(() => {
      expect(screen.getByDisplayValue('Daily Digest Copy')).toBeInTheDocument()
    })

    // Click the Githatch logo button — should clear duplicatingConfig
    fireEvent.click(screen.getByRole('button', { name: /githatch/i }))

    // Back on tasks view
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /\+ new task/i }).length).toBeGreaterThan(0)
    })

    // Click + New task — duplicatingConfig must be null, so name input is blank
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    const nameInput = screen.getByRole('textbox', { name: /task name/i })
    expect(nameInput).toHaveValue('')
  })

  it('shows edit-task view when handleEditTask is called', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
    )
    render(<App />, { wrapper })
    const editBtn = await screen.findByRole('button', { name: /edit/i })
    fireEvent.click(editBtn)
    await waitFor(() => expect(screen.getByRole('button', { name: /← back/i })).toBeInTheDocument())
  })

  it('shows an error in the tasks view when loading a task to edit fails', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockRejectedValue(new Error('404 Not Found'))
    render(<App />, { wrapper })
    const editBtn = await screen.findByRole('button', { name: /edit/i })
    fireEvent.click(editBtn)
    expect(await screen.findByText('404 Not Found')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /edit/i })).toBeInTheDocument()
  })

  it('shows an error in the tasks view when loading a task to duplicate fails', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockRejectedValue(new Error('Network error'))
    render(<App />, { wrapper })
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })
    fireEvent.click(duplicateBtn)
    expect(await screen.findByText('Network error')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /duplicate/i })).toBeInTheDocument()
  })

  it('disables Edit and Duplicate buttons while a handleEditTask fetch is in-flight', async () => {
    const taskA: GithatchTask = {
      slug: 'task-a',
      displayName: 'Task A',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-task-a.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Do A.',
    }
    const taskB: GithatchTask = {
      slug: 'task-b',
      displayName: 'Task B',
      schedule: '0 10 * * *',
      workflowId: 2,
      path: '.github/workflows/githatch-task-b.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Do B.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [taskA, taskB] })

    let resolveA: (yaml: string) => void = () => {}
    const yamlA =
      'name: Task A\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Do A.\n'
    vi.mocked(github.fetchFileContent).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveA = resolve
      }),
    )

    render(<App />, { wrapper })

    const editBtns = await screen.findAllByRole('button', { name: /edit/i })
    fireEvent.click(editBtns[0]) // click Edit on Task A — slow fetch

    // While fetch is in-flight, all Edit and Duplicate buttons must be disabled
    await waitFor(() => {
      const btns = screen.getAllByRole('button', { name: /edit/i })
      btns.forEach((b) => expect(b).toBeDisabled())
      const dupBtns = screen.getAllByRole('button', { name: /duplicate/i })
      dupBtns.forEach((b) => expect(b).toBeDisabled())
    })

    // Resolve the fetch — editor opens, buttons re-enable (view changes)
    await act(async () => {
      resolveA(yamlA)
    })
    expect(screen.getByRole('button', { name: /← back/i })).toBeInTheDocument()
  })

  it('clears saveError immediately when navigating to new-task view', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockRejectedValue(new Error('Load failed'))

    render(<App />, { wrapper })
    // Trigger a load error (shows saveError in tasks view)
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })
    fireEvent.click(duplicateBtn)
    expect(await screen.findByText('Load failed')).toBeInTheDocument()

    // Navigate to new-task — saveError should be cleared immediately, not carried into new-task form
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    expect(screen.queryByText('Load failed')).not.toBeInTheDocument()
  })

  it('clears saveError when navigating Back from new-task view', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockRejectedValue(new Error('Load failed'))

    render(<App />, { wrapper })
    // Trigger a load error (shows saveError in tasks view)
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })
    fireEvent.click(duplicateBtn)
    expect(await screen.findByText('Load failed')).toBeInTheDocument()

    // Navigate to new-task and back
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.click(screen.getByRole('button', { name: /← back/i }))

    // saveError should be gone
    expect(screen.queryByText('Load failed')).not.toBeInTheDocument()
  })

  it('clears saveError when Switch repo is clicked', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockRejectedValue(new Error('Load failed'))

    render(<App />, { wrapper })
    // Trigger a duplicate error so saveError is set
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })
    fireEvent.click(duplicateBtn)
    expect(await screen.findByText('Load failed')).toBeInTheDocument()

    // Click Switch repo — should clear saveError
    fireEvent.click(screen.getByRole('button', { name: /switch repo/i }))

    await waitFor(() => {
      expect(screen.queryByText('Load failed')).not.toBeInTheDocument()
    })
  })

  it('clears saveError immediately when Duplicate is clicked while error is showing', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })

    // First call rejects; second call never resolves (in-flight while we check state)
    vi.mocked(github.fetchFileContent).mockRejectedValueOnce(new Error('Load failed'))
    vi.mocked(github.fetchFileContent).mockReturnValueOnce(new Promise<string>(() => {}))

    render(<App />, { wrapper })
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })

    fireEvent.click(duplicateBtn)
    expect(await screen.findByText('Load failed')).toBeInTheDocument()

    // Second click — saveError must clear immediately (before fetch resolves)
    fireEvent.click(duplicateBtn)
    expect(screen.queryByText('Load failed')).not.toBeInTheDocument()
  })

  it('clears saveError when switching to Tools tab and back to Tasks', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockRejectedValue(new Error('Load failed'))

    render(<App />, { wrapper })
    const duplicateBtn = await screen.findByRole('button', { name: /duplicate/i })
    fireEvent.click(duplicateBtn)
    expect(await screen.findByText('Load failed')).toBeInTheDocument()

    // Switch to Tools — saveError must be cleared
    fireEvent.click(screen.getByRole('button', { name: /^tools$/i }))
    // Switch back to Tasks — stale error must not reappear
    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }))
    expect(screen.queryByText('Load failed')).not.toBeInTheDocument()
  })

  it('when rename delete and rollback both fail, shows descriptive error naming both slugs and reloads tasks', async () => {
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
    )
    // upsert succeeds; delete (old file) fails; rollback delete also fails
    vi.mocked(github.deleteWorkflowFile).mockRejectedValue(new Error('Network error'))

    render(<App />, { wrapper })

    // Navigate to edit form
    const editBtn = await screen.findByRole('button', { name: /^edit$/i })
    fireEvent.click(editBtn)
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }))

    // Change the task name to trigger a rename
    const nameInput = screen.getByRole('textbox', { name: /task name/i })
    fireEvent.change(nameInput, { target: { value: 'Brand New Name' } })

    // Clear mockLoad call count so we can count calls from the catch block specifically
    mockLoad.mockClear()

    // Submit form → preview
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    // Confirm commit → triggers handleEditFormSubmit with new slug
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))

    // Error must mention both the old slug and the new slug
    await waitFor(() => {
      expect(
        screen.getByText(/both "daily-digest" and "brand-new-name" workflow files now exist/i),
      ).toBeInTheDocument()
    })

    // loadTasks must have been called to refresh the task list with the actual repo state
    expect(mockLoad).toHaveBeenCalledTimes(1)
  })

  it('when rename delete fails but rollback succeeds, shows a clear message that original task is unchanged', async () => {
    // Bug: throw deleteErr surfaces a raw API error like "Network error" implying the user's
    // original file was affected, when in fact the state is perfectly clean (new file rolled back,
    // old file never touched). Fix: replace throw deleteErr with a user-friendly message.
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
    )
    // upsert succeeds; delete (old file) fails; rollback delete succeeds
    vi.mocked(github.deleteWorkflowFile)
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(undefined)

    render(<App />, { wrapper })

    const editBtn = await screen.findByRole('button', { name: /^edit$/i })
    fireEvent.click(editBtn)
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }))

    // Change the task name to trigger a rename
    const nameInput = screen.getByRole('textbox', { name: /task name/i })
    fireEvent.change(nameInput, { target: { value: 'Brand New Name' } })

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))

    // Error must clearly state the original task is unchanged, not expose raw API error
    await waitFor(() => {
      expect(screen.getByText(/rename failed.*original task is unchanged/i)).toBeInTheDocument()
    })

    // Must NOT show the raw API error that implies original was affected
    expect(screen.queryByText(/network error/i)).not.toBeInTheDocument()
  })

  it('calls loadTasks inside the id guard after a successful edit-form save', async () => {
    // Regression: loadTasks() in handleEditFormSubmit success path was outside the
    // id === editLoadRequestId.current guard, so a concurrent onRefresh() from an unmounted
    // TaskRow delete could fire a stale load even when the guard had already failed.
    authWithRepo()
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
    )
    vi.mocked(github.upsertWorkflowFile).mockResolvedValue(undefined)

    render(<App />, { wrapper })

    const editBtn = await screen.findByRole('button', { name: /^edit$/i })
    fireEvent.click(editBtn)
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }))
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    // Clear mount-effect load so only the post-save load is counted
    mockLoad.mockClear()

    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))

    // loadTasks must be called once after the successful save
    await waitFor(() => expect(mockLoad).toHaveBeenCalledOnce())
  })

  it('calls loadTasks inside the id guard when edit-form save fails with a network error', async () => {
    // Regression: loadTasks() in the handleEditFormSubmit catch block had no id guard, so a
    // concurrent onRefresh() could cause a stale load after a failed save.
    authWithRepo()
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
    )
    vi.mocked(github.upsertWorkflowFile).mockRejectedValue(new Error('Network error'))

    render(<App />, { wrapper })

    const editBtn = await screen.findByRole('button', { name: /^edit$/i })
    fireEvent.click(editBtn)
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }))
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    mockLoad.mockClear()

    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))

    // Error must appear and loadTasks must be called to refresh state
    await waitFor(() => expect(screen.getByText('Network error')).toBeInTheDocument())
    expect(mockLoad).toHaveBeenCalledOnce()
  })

  it('calls load after successful new-task submission so workflowId is populated', async () => {
    vi.mocked(github.upsertWorkflowFile).mockResolvedValue(undefined)
    render(<App />, { wrapper })

    // Clear the initial loadTasks call from mount effect
    mockLoad.mockClear()

    // Navigate to new-task view
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])

    // Fill in the form (issue_comment is default output, so issue number field is visible)
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'My Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })

    // Preview step
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))
    expect(screen.getByRole('button', { name: /commit to repo/i })).toBeInTheDocument()

    // Confirm — triggers handleTaskFormSubmit
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))

    await waitFor(() => expect(github.upsertWorkflowFile).toHaveBeenCalledOnce())
    // load must be called to replace the optimistic workflowId:undefined entry
    await waitFor(() => expect(mockLoad).toHaveBeenCalledOnce())
  })

  it('calls loadTasks before addTask in handleTaskFormSubmit so React 18 batching preserves the optimistic insert', async () => {
    // Regression: reversed order (addTask then load) causes setTasks([]) from load() to
    // overwrite addTask's functional updater in the same React 18 batch → tasks=[].
    // Correct order: load() first (setTasks([])), addTask() second (functional updater
    // receives [] as prev → [newTask]).
    vi.mocked(github.upsertWorkflowFile).mockResolvedValue(undefined)

    render(<App />, { wrapper })
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'My Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))

    // Set up call-order tracking right before commit so only submit-time calls are captured.
    // The mount-effect load() already fired earlier and must not pollute the order check.
    const callOrder: string[] = []
    mockLoad.mockImplementation(() => {
      callOrder.push('load')
    })
    mockAddTask.mockImplementation(() => {
      callOrder.push('addTask')
    })

    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))

    await waitFor(() => expect(callOrder).toContain('load'))
    await waitFor(() => expect(callOrder).toContain('addTask'))

    expect(callOrder.indexOf('load')).toBeLessThan(callOrder.indexOf('addTask'))
  })

  it('About button is disabled while edit-form save is in-flight', async () => {
    // Regression guard: About button lacked disabled={saving}, so clicking it during a save
    // invalidated the editLoadRequestId guard, causing loadTasks() to be skipped after a
    // successful save — leaving the task list stale with the task silently missing.
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })
    vi.mocked(github.fetchFileContent).mockResolvedValue(
      'name: Daily Digest\non:\n  schedule:\n    - cron: "0 9 * * *"\n  workflow_dispatch:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: anthropics/claude-code-action@v1\n        with:\n          prompt: |\n            Summarize.\n',
    )

    vi.mocked(github.upsertWorkflowFile).mockReturnValueOnce(new Promise<void>(() => {}))

    render(<App />, { wrapper })

    const editBtn = await screen.findByRole('button', { name: /^edit$/i })
    fireEvent.click(editBtn)
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }))
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    // Start slow commit — saving=true
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /committing/i })).toBeDisabled())

    // About button must be disabled while saving is in-flight
    expect(screen.getByRole('button', { name: /about/i })).toBeDisabled()
  })

  it('Githatch logo re-enables after save completes so navigation and next form work', async () => {
    // Regression guard: logo is disabled while saving=true (prevents mid-save navigation);
    // after save resolves, logo must re-enable so the user can navigate away normally.
    let resolveUpsert!: () => void
    vi.mocked(github.upsertWorkflowFile).mockReturnValueOnce(
      new Promise<void>((res) => {
        resolveUpsert = res
      }),
    )

    render(<App />, { wrapper })

    // Navigate to new-task, fill out form, advance to preview
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'My Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    // Start commit — logo must be disabled while in-flight
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /committing/i })).toBeDisabled())
    expect(screen.getByRole('button', { name: /githatch/i })).toBeDisabled()

    // Resolve the save — logo must become enabled again
    resolveUpsert()
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /\+ new task/i }).length).toBeGreaterThan(0),
    )
    expect(screen.getByRole('button', { name: /githatch/i })).not.toBeDisabled()

    // Open a brand new task form — the commit button must NOT be stuck loading
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'Another Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do that thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    const commitBtn = screen.getByRole('button', { name: /commit to repo/i })
    expect(commitBtn).not.toBeDisabled()
  })

  it('About button is disabled while save is in-flight', async () => {
    // Regression: About button lacked disabled={saving}, so clicking it during a save incremented
    // editLoadRequestId, invalidating the save handler's guard. The save completed on GitHub but
    // loadTasks()/addTask() were skipped, leaving the task list stale with no error shown.
    mockUseTasks.mockReturnValue(defaultTasksState)
    vi.mocked(github.upsertWorkflowFile).mockReturnValueOnce(new Promise<void>(() => {}))

    render(<App />, { wrapper })

    // Open new-task form, fill in required fields, reach the review/commit screen
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'Test Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))

    // Wait for the commit button to appear (now on review step)
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    // Start an in-flight save (never resolves)
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /committing/i })).toBeDisabled())

    // About button must be disabled while saving is in-flight (matches logo button behavior)
    expect(screen.getByRole('button', { name: /about/i })).toBeDisabled()
  })

  it('logout button is disabled while save is in-flight', async () => {
    // Bug fix sprint 310: UserMenu logout button lacked disabled={saving}, so if the user
    // logged out while a rename+rollback was in-flight, the critical "both files exist" error
    // was silently swallowed (id guard in catch failed after editLoadRequestId was incremented).
    // Fix: pass disabled={saving} to UserMenu so logout is blocked during save.
    vi.mocked(github.upsertWorkflowFile).mockReturnValueOnce(new Promise<void>(() => {}))

    render(<App />, { wrapper })

    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'My Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /committing/i })).toBeDisabled())

    expect(screen.getByRole('button', { name: /logout/i })).toBeDisabled()
  })

  it('delete button is disabled while an edit fetch is in-flight', async () => {
    // Sprint 379 primary fix: delete button gains `|| editLoading` in its disabled condition.
    // Prior race: user could open and confirm a delete while App was mid-flight fetching the
    // task YAML; the stale edit fetch completing after the delete would silently re-create the
    // deleted file. The primary guard is now the disabled UI; onRefresh still increments
    // editLoadRequestId as defence-in-depth.
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })

    vi.mocked(github.fetchFileContent).mockReturnValueOnce(
      new Promise<string>(() => {
        // never resolves — keeps editLoading=true indefinitely
      }),
    )

    render(<App />, { wrapper })

    // Click Edit — slow fetch starts, editLoading becomes true
    const editBtn = await screen.findByRole('button', { name: /^edit$/i })
    fireEvent.click(editBtn)

    // Delete button must be disabled while editLoading is true
    await waitFor(() => expect(screen.getByRole('button', { name: /delete task/i })).toBeDisabled())
  })

  it('Githatch logo button is disabled while save is in-flight', async () => {
    // Regression: logo button lacked disabled={saving}, allowing navigation mid-save which
    // could silently drop rename errors (old + new workflow files left in repo with no UI feedback).
    render(<App />, { wrapper })

    // Navigate to new-task, fill form, reach the commit screen
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'My Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))

    // Start a commit that never resolves — saving=true
    vi.mocked(github.upsertWorkflowFile).mockReturnValueOnce(new Promise<void>(() => {}))
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /committing/i })).toBeDisabled())

    // Logo button must be disabled while saving is in-flight
    expect(screen.getByRole('button', { name: /githatch/i })).toBeDisabled()
  })

  it('logout button is blocked during save so the save handler always completes with a valid token', async () => {
    // Regression: onLogout incremented editLoadRequestId, invalidating the save handler if the
    // user clicked logout while save was in-flight — loadTasks/addTask were then skipped and
    // the task list was left stale. Primary fix: UserMenu logout button is now disabled={saving},
    // preventing the click. onLogout still increments editLoadRequestId as defence-in-depth.
    authWithRepo()

    let resolveUpsert!: () => void
    vi.mocked(github.upsertWorkflowFile).mockReturnValueOnce(
      new Promise<void>((res) => {
        resolveUpsert = res
      }),
    )

    render(<App />, { wrapper })

    // Fill new-task form and start commit (save in-flight, never resolves yet)
    fireEvent.click(screen.getAllByRole('button', { name: /\+ new task/i })[0])
    fireEvent.change(screen.getByLabelText(/task name/i), { target: { value: 'My Task' } })
    fireEvent.change(screen.getByLabelText(/prompt/i), { target: { value: 'Do the thing.' } })
    fireEvent.change(screen.getByPlaceholderText(/issue number/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /create task/i }))
    await waitFor(() => screen.getByRole('button', { name: /commit to repo/i }))
    fireEvent.click(screen.getByRole('button', { name: /commit to repo/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /committing/i })).toBeDisabled())

    // Logout button must be disabled — user cannot log out during an in-flight save
    expect(screen.getByRole('button', { name: /logout/i })).toBeDisabled()

    // Clear call history — only count calls from save completion
    mockLoad.mockClear()
    mockAddTask.mockClear()

    // Resolve the save — loadTasks and addTask must be called (save completed normally)
    await act(async () => {
      resolveUpsert()
    })

    await waitFor(() => expect(mockLoad).toHaveBeenCalled())
    await waitFor(() => expect(mockAddTask).toHaveBeenCalled())
  })

  it('re-enables Edit and Duplicate after navigating away during an in-flight edit load', async () => {
    // Bug: navigation handlers increment editLoadRequestId (cancels the in-flight fetch) but
    // omit setEditLoading(false). The finally block guards setEditLoading(false) behind
    // id === editLoadRequestId.current, so the flag stays true permanently — Edit and Duplicate
    // remain disabled for the rest of the session.
    const task: GithatchTask = {
      slug: 'daily-digest',
      displayName: 'Daily Digest',
      schedule: '0 9 * * *',
      workflowId: 1,
      path: '.github/workflows/githatch-daily-digest.yml',
      enabled: true,
      outputDestination: { type: 'new_issue' },
      prompt: 'Summarize.',
    }
    mockUseTasks.mockReturnValue({ ...defaultTasksState, tasks: [task] })

    // Fetch that never resolves — keeps editLoading=true indefinitely
    vi.mocked(github.fetchFileContent).mockReturnValueOnce(new Promise<string>(() => {}))

    render(<App />, { wrapper })

    // Click Edit — slow fetch starts, editLoading becomes true
    const editBtn = await screen.findByRole('button', { name: /edit/i })
    fireEvent.click(editBtn)

    // Confirm buttons are disabled while in-flight
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /edit/i })).toBeDisabled()
      expect(screen.getByRole('button', { name: /duplicate/i })).toBeDisabled()
    })

    // Navigate to Tools (increments editLoadRequestId, cancels in-flight fetch)
    fireEvent.click(screen.getByRole('button', { name: /^tools$/i }))
    // Navigate back to Tasks so TaskList is visible
    fireEvent.click(screen.getByRole('button', { name: /^tasks$/i }))

    // Edit and Duplicate must be re-enabled — editLoading must have been cleared on navigation
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /edit/i })).not.toBeDisabled()
      expect(screen.getByRole('button', { name: /duplicate/i })).not.toBeDisabled()
    })
  })
})
