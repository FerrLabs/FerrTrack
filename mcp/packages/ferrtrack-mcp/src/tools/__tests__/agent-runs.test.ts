import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ZodTypeAny } from 'zod';
import type { McpServer } from '@ferrlabs/mcp-core';

process.env.FERRLABS_API_TOKEN = 'test-token';

type Handler = (params: Record<string, unknown>) => Promise<{ content: { text?: string }[] }>;

const handlers = new Map<string, Handler>();
const schemas = new Map<string, Record<string, ZodTypeAny>>();
const mockServer = {
  tool: vi.fn(
    (name: string, _desc: string, schema: Record<string, ZodTypeAny>, ...rest: unknown[]) => {
      handlers.set(name, rest[rest.length - 1] as Handler);
      schemas.set(name, schema);
    },
  ),
} as unknown as McpServer;

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function ok(status: number, body: unknown): Response {
  return {
    ok: true,
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

function failure(status: number, code: string, error: string): Response {
  return {
    ok: false,
    status,
    text: () => Promise.resolve(JSON.stringify({ error, code })),
  } as unknown as Response;
}

const TRACK = 'https://api.ferrtrack.com';
const STARTED = { runs: [{ repo: 'o/a', run_id: 'r1', status: 'queued' }], run_id: 'r1' };

describe('agent run tools', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    handlers.clear();
    schemas.clear();
    const { registerAgentRunTools } = await import('../agent-runs.js');
    registerAgentRunTools(mockServer);
  });

  it.each([
    [undefined, {}],
    [['o/a', 'o/b'], { repos: ['o/a', 'o/b'] }],
  ])('launch_agent_run posts repos %s', async (repos, body) => {
    mockFetch.mockResolvedValue(ok(202, STARTED));

    const result = await handlers.get('launch_agent_run')!({ issue_ref: 'FT/12', repos });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toBe(`${TRACK}/issues/FT%2F12/agent-runs`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(body);
    expect(JSON.parse(result.content[0].text!)).toEqual(STARTED);
  });

  it('launch_agent_run takes one to five repositories', () => {
    const repos = schemas.get('launch_agent_run')!.repos;
    expect(repos.safeParse(undefined).success).toBe(true);
    expect(repos.safeParse(['o/a']).success).toBe(true);
    expect(repos.safeParse([]).success).toBe(false);
    expect(repos.safeParse(Array(6).fill('o/a')).success).toBe(false);
  });

  it.each([
    [404, 'ISSUE_NOT_FOUND', /nothing was launched/],
    [400, 'ISSUE_REPOSITORIES_INVALID', /api said no.*repositories\.available/],
    [409, 'AGENT_RUN_ALREADY_RUNNING', /api said no.*get_agent_runs/],
    [503, 'AGENT_LAUNCH_UNAVAILABLE', /api said no.*FerrTrack settings/],
    [403, 'TOKEN_SCOPE_REQUIRED', /issues:write/],
    [400, 'AGENT_LAUNCH_REJECTED', /api said no$/],
  ])('launch_agent_run explains %s %s', async (status, code, pattern) => {
    mockFetch.mockResolvedValue(failure(status, code, 'api said no'));

    const call = handlers.get('launch_agent_run')!({ issue_ref: 'FT-1' });

    await expect(call).rejects.toThrow(`${code} (HTTP ${status})`);
    await expect(call).rejects.toThrow(pattern);
  });

  it('get_agent_runs reads the runs and the ticket repositories', async () => {
    const runs = [{ repo: 'o/a', status: 'running', terminal: false, pr_url: null }];
    const repositories = { repos: ['o/a'], explicit: false, default: 'o/a', available: ['o/a'] };
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(ok(200, url.endsWith('/agent-runs') ? runs : repositories)),
    );

    const result = await handlers.get('get_agent_runs')!({ issue_ref: 'FT-12' });

    expect(mockFetch.mock.calls.map(([url, init]) => [String(url), init.method])).toEqual([
      [`${TRACK}/issues/FT-12/agent-runs`, 'GET'],
      [`${TRACK}/issues/FT-12/repositories`, 'GET'],
    ]);
    expect(JSON.parse(result.content[0].text!)).toEqual({ runs, repositories });
  });

  it('get_agent_runs surfaces API errors', async () => {
    mockFetch.mockResolvedValue(failure(404, 'ISSUE_NOT_FOUND', 'no issue `FT-9`'));

    await expect(handlers.get('get_agent_runs')!({ issue_ref: 'FT-9' })).rejects.toThrow(
      'no issue',
    );
  });
});
