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

function noContent(): Response {
  return { ok: true, status: 204, text: () => Promise.resolve('') } as unknown as Response;
}

function failure(status: number, code: string, error = 'api said no'): Response {
  return {
    ok: false,
    status,
    text: () => Promise.resolve(JSON.stringify({ error, code })),
  } as unknown as Response;
}

function lastCall(): { url: string; method: string; body: unknown } {
  const [url, init] = mockFetch.mock.lastCall!;
  return {
    url: String(url),
    method: init.method ?? 'GET',
    body: init.body ? JSON.parse(init.body) : undefined,
  };
}

const TRACK = 'https://api.ferrtrack.com';

describe('github repo link tools', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    handlers.clear();
    schemas.clear();
    const { registerGithubRepoTools } = await import('../github-repos.js');
    registerGithubRepoTools(mockServer);
  });

  it('list_available_github_repos reads the org installation repos', async () => {
    const body = {
      configured: true,
      installed: true,
      install_url: 'https://github.com/apps/x/installations/new',
      incomplete: false,
      repositories: [{ full_name: 'FerrLabs/FerrTrack', private: false }],
    };
    mockFetch.mockResolvedValue(ok(200, body));

    const result = await handlers.get('list_available_github_repos')!({});

    expect(lastCall()).toEqual({
      url: `${TRACK}/org/github-app/repositories`,
      method: 'GET',
      body: undefined,
    });
    expect(JSON.parse(result.content[0].text!)).toEqual(body);
  });

  it('list_available_github_repos surfaces a 403', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(handlers.get('list_available_github_repos')!({})).rejects.toThrow('not allowed');
  });

  it('list_project_github_repos reads the project links and encodes the slug', async () => {
    const body = [{ id: 'r1', owner: 'FerrLabs', repo: 'FerrTrack', sync_direction: 'inbound' }];
    mockFetch.mockResolvedValue(ok(200, body));

    const result = await handlers.get('list_project_github_repos')!({ project_slug: 'a/b' });

    expect(lastCall()).toEqual({
      url: `${TRACK}/projects/a%2Fb/github/repos`,
      method: 'GET',
      body: undefined,
    });
    expect(JSON.parse(result.content[0].text!)).toEqual(body);
  });

  it('list_project_github_repos surfaces a 403', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(
      handlers.get('list_project_github_repos')!({ project_slug: 'ft' }),
    ).rejects.toThrow('not allowed');
  });

  it('link_project_github_repo posts owner, repo and sync_direction', async () => {
    const created = { id: 'r1', owner: 'FerrLabs', repo: 'FerrTrack', sync_direction: 'outbound' };
    mockFetch.mockResolvedValue(ok(201, created));

    const result = await handlers.get('link_project_github_repo')!({
      project_slug: 'ft',
      owner: 'FerrLabs',
      repo: 'FerrTrack',
      sync_direction: 'outbound',
    });

    expect(lastCall()).toEqual({
      url: `${TRACK}/projects/ft/github/repos`,
      method: 'POST',
      body: { owner: 'FerrLabs', repo: 'FerrTrack', sync_direction: 'outbound' },
    });
    expect(JSON.parse(result.content[0].text!)).toEqual(created);
  });

  it('link_project_github_repo omits sync_direction when not given', async () => {
    mockFetch.mockResolvedValue(ok(201, {}));

    await handlers.get('link_project_github_repo')!({
      project_slug: 'ft',
      owner: 'FerrLabs',
      repo: 'FerrTrack',
    });

    expect(lastCall().body).toEqual({ owner: 'FerrLabs', repo: 'FerrTrack' });
  });

  it('link_project_github_repo schema only accepts the API sync directions', () => {
    const direction = schemas.get('link_project_github_repo')!.sync_direction;
    for (const value of ['inbound', 'outbound', 'bidirectional']) {
      expect(direction.safeParse(value).success).toBe(true);
    }
    expect(direction.safeParse('both').success).toBe(false);
  });

  it.each([
    [403, 'GITHUB_OWNER_NOT_CLAIMED', /claimed by another organization/],
    [409, 'GITHUB_REPO_ALREADY_CONNECTED', /already connected/],
    [400, 'VALIDATION', /list_available_github_repos/],
  ])('link_project_github_repo maps %s %s', async (status, code, pattern) => {
    mockFetch.mockResolvedValue(failure(status, code));

    const call = handlers.get('link_project_github_repo')!({
      project_slug: 'ft',
      owner: 'o',
      repo: 'r',
    });
    await expect(call).rejects.toThrow(pattern);
    await expect(call).rejects.toThrow(`${code} (HTTP ${status})`);
  });

  it('link_project_github_repo passes a plain 403 through', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(
      handlers.get('link_project_github_repo')!({ project_slug: 'ft', owner: 'o', repo: 'r' }),
    ).rejects.toThrow('not allowed');
  });

  it('unlink_project_github_repo deletes by id and handles 204', async () => {
    mockFetch.mockResolvedValue(noContent());

    const result = await handlers.get('unlink_project_github_repo')!({
      project_slug: 'ft',
      repo_id: 'r1',
    });

    expect(lastCall()).toEqual({
      url: `${TRACK}/projects/ft/github/repos/r1`,
      method: 'DELETE',
      body: undefined,
    });
    expect(result.content[0].text).toBe('GitHub repo link r1 removed.');
  });

  it('unlink_project_github_repo encodes the id', async () => {
    mockFetch.mockResolvedValue(noContent());

    await handlers.get('unlink_project_github_repo')!({ project_slug: 'ft', repo_id: 'a/b' });

    expect(lastCall().url).toBe(`${TRACK}/projects/ft/github/repos/a%2Fb`);
  });

  it('unlink_project_github_repo maps GITHUB_REPO_NOT_FOUND', async () => {
    mockFetch.mockResolvedValue(failure(404, 'GITHUB_REPO_NOT_FOUND'));

    await expect(
      handlers.get('unlink_project_github_repo')!({ project_slug: 'ft', repo_id: 'x' }),
    ).rejects.toThrow(/list_project_github_repos/);
  });

  it('unlink_project_github_repo surfaces a 403', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(
      handlers.get('unlink_project_github_repo')!({ project_slug: 'ft', repo_id: 'x' }),
    ).rejects.toThrow('not allowed');
  });
});
