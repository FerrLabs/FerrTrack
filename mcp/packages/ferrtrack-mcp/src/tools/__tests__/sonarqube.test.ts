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
  const [url, init] = mockFetch.mock.calls[0];
  return {
    url: String(url),
    method: init.method ?? 'GET',
    body: init.body ? JSON.parse(init.body) : undefined,
  };
}

const TRACK = 'https://api.ferrtrack.com';

const ADMIN_PATTERN = /user token of an organization owner or admin/;

describe('sonarqube link tools', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    handlers.clear();
    schemas.clear();
    const { registerSonarqubeTools } = await import('../sonarqube.js');
    registerSonarqubeTools(mockServer);
  });

  it('list_available_sonarqube_projects reads /sonarqube/projects without a query', async () => {
    const body = {
      items: [{ key: 'k', name: 'K', linked_to: null, suggested: false }],
      has_more: false,
    };
    mockFetch.mockResolvedValue(ok(200, body));

    const result = await handlers.get('list_available_sonarqube_projects')!({});

    expect(lastCall()).toEqual({
      url: `${TRACK}/sonarqube/projects`,
      method: 'GET',
      body: undefined,
    });
    expect(JSON.parse(result.content[0].text!)).toEqual(body);
  });

  it('list_available_sonarqube_projects sends q, page and project as an encoded query', async () => {
    mockFetch.mockResolvedValue(ok(200, { items: [], has_more: false }));

    await handlers.get('list_available_sonarqube_projects')!({
      q: 'a b&c',
      page: 2,
      project: 'ft',
    });

    expect(lastCall().url).toBe(`${TRACK}/sonarqube/projects?q=a+b%26c&page=2&project=ft`);
  });

  it('list_available_sonarqube_projects explains an org-token 403', async () => {
    mockFetch.mockResolvedValue(failure(403, 'ORG_ADMIN_REQUIRED'));

    const call = handlers.get('list_available_sonarqube_projects')!({});
    await expect(call).rejects.toThrow(ADMIN_PATTERN);
    await expect(call).rejects.toThrow('ORG_ADMIN_REQUIRED (HTTP 403)');
  });

  it('get_project_sonarqube reads the project view and encodes the slug', async () => {
    const body = { connected: true, links: [{ sonar_project_key: 'k' }] };
    mockFetch.mockResolvedValue(ok(200, body));

    const result = await handlers.get('get_project_sonarqube')!({ project_slug: 'a/b' });

    expect(lastCall()).toEqual({
      url: `${TRACK}/projects/a%2Fb/sonarqube`,
      method: 'GET',
      body: undefined,
    });
    expect(JSON.parse(result.content[0].text!)).toEqual(body);
  });

  it('get_project_sonarqube surfaces a 403', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(handlers.get('get_project_sonarqube')!({ project_slug: 'ft' })).rejects.toThrow(
      'not allowed',
    );
  });

  it('link_project_sonarqube puts the key with types and min_severity', async () => {
    const body = { connected: true, links: [], sync: { created: 3 }, sync_error: null };
    mockFetch.mockResolvedValue(ok(201, body));

    const result = await handlers.get('link_project_sonarqube')!({
      project_slug: 'ft',
      sonar_project_key: 'org_repo',
      types: 'BUG,CODE_SMELL',
      min_severity: 'MINOR',
    });

    expect(lastCall()).toEqual({
      url: `${TRACK}/projects/ft/sonarqube`,
      method: 'PUT',
      body: { sonar_project_key: 'org_repo', types: 'BUG,CODE_SMELL', min_severity: 'MINOR' },
    });
    expect(JSON.parse(result.content[0].text!)).toEqual(body);
  });

  it('link_project_sonarqube omits optional fields when not given', async () => {
    mockFetch.mockResolvedValue(ok(201, {}));

    await handlers.get('link_project_sonarqube')!({ project_slug: 'ft', sonar_project_key: 'k' });

    expect(lastCall().body).toEqual({ sonar_project_key: 'k' });
  });

  it('link_project_sonarqube schema mirrors the API validation', () => {
    const { types, min_severity, sonar_project_key } = schemas.get('link_project_sonarqube')!;
    expect(types.safeParse('BUG').success).toBe(true);
    expect(types.safeParse('BUG, VULNERABILITY,CODE_SMELL').success).toBe(true);
    expect(types.safeParse('BUG,').success).toBe(false);
    expect(types.safeParse('HOTSPOT').success).toBe(false);
    expect(min_severity.safeParse('BLOCKER').success).toBe(true);
    expect(min_severity.safeParse('major').success).toBe(false);
    expect(sonar_project_key.safeParse('').success).toBe(false);
    expect(sonar_project_key.safeParse('k'.repeat(401)).success).toBe(false);
  });

  it.each([
    [403, 'ORG_ADMIN_REQUIRED', ADMIN_PATTERN],
    [422, 'SONAR_PROJECT_NOT_FOUND', /list_available_sonarqube_projects/],
    [409, 'SONAR_LEGACY_LINK_EXISTS', /own token/],
    [409, 'SONAR_PROJECT_ALREADY_LINKED', /another project/],
  ])('link_project_sonarqube maps %s %s', async (status, code, pattern) => {
    mockFetch.mockResolvedValue(failure(status, code));

    const call = handlers.get('link_project_sonarqube')!({
      project_slug: 'ft',
      sonar_project_key: 'k',
    });
    await expect(call).rejects.toThrow(pattern);
    await expect(call).rejects.toThrow(`${code} (HTTP ${status})`);
  });

  it('link_project_sonarqube passes a plain 403 through', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(
      handlers.get('link_project_sonarqube')!({ project_slug: 'ft', sonar_project_key: 'k' }),
    ).rejects.toThrow('not allowed');
  });

  it('unlink_project_sonarqube deletes one link by key', async () => {
    mockFetch.mockResolvedValue(noContent());

    const result = await handlers.get('unlink_project_sonarqube')!({
      project_slug: 'ft',
      sonar_project_key: 'org:repo',
    });

    expect(lastCall()).toEqual({
      url: `${TRACK}/projects/ft/sonarqube?key=org%3Arepo`,
      method: 'DELETE',
      body: undefined,
    });
    expect(result.content[0].text).toBe('SonarQube link org:repo removed from ft.');
  });

  it('unlink_project_sonarqube without a key removes all links', async () => {
    mockFetch.mockResolvedValue(noContent());

    const result = await handlers.get('unlink_project_sonarqube')!({ project_slug: 'ft' });

    expect(lastCall().url).toBe(`${TRACK}/projects/ft/sonarqube`);
    expect(lastCall().method).toBe('DELETE');
    expect(result.content[0].text).toBe('SonarQube links removed from ft.');
  });

  it.each([
    [403, 'ORG_ADMIN_REQUIRED', ADMIN_PATTERN],
    [404, 'SONAR_LINK_NOT_FOUND', /get_project_sonarqube/],
  ])('unlink_project_sonarqube maps %s %s', async (status, code, pattern) => {
    mockFetch.mockResolvedValue(failure(status, code));

    const call = handlers.get('unlink_project_sonarqube')!({
      project_slug: 'ft',
      sonar_project_key: 'k',
    });
    await expect(call).rejects.toThrow(pattern);
    await expect(call).rejects.toThrow(code);
  });

  it('unlink_project_sonarqube passes a plain 403 through', async () => {
    mockFetch.mockResolvedValue(failure(403, 'FORBIDDEN', 'not allowed'));

    await expect(handlers.get('unlink_project_sonarqube')!({ project_slug: 'ft' })).rejects.toThrow(
      'not allowed',
    );
  });
});
