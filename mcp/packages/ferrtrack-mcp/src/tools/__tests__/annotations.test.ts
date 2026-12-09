import { describe, it, expect, vi } from 'vitest';
import type { McpServer } from '@ferrlabs/mcp-core';

process.env.FERRLABS_API_TOKEN = 'test-token';

type Annotations = { readOnlyHint?: boolean; destructiveHint?: boolean };

const annotations = new Map<string, Annotations | undefined>();
const mockServer = {
  tool: vi.fn((name: string, _desc: string, _schema: unknown, ...rest: unknown[]) => {
    annotations.set(name, rest.length > 1 ? (rest[0] as Annotations) : undefined);
  }),
} as unknown as McpServer;

const DESTRUCTIVE = [
  'delete_issue',
  'delete_issue_comment',
  'delete_issue_dependency',
  'unlink_project_github_repo',
  'unlink_project_sonarqube',
  'delete_cycle',
  'delete_milestone',
];
const READ_ONLY = [
  'list_track_projects',
  'get_project',
  'list_track_issues',
  'get_issue',
  'list_issue_links',
  'list_issue_dependencies',
  'list_available_github_repos',
  'list_project_github_repos',
  'list_available_sonarqube_projects',
  'get_project_sonarqube',
  'list_issue_comments',
  'get_issue_metadata',
  'list_cycles',
  'list_cycle_issues',
  'list_milestones',
  'list_track_users',
  'search_track',
  'get_agent_runs',
];

describe('tool annotations', async () => {
  const { registerProjectTools } = await import('../projects.js');
  const { registerIssueDetailsTool } = await import('../issue-details.js');
  const { registerIssueTools } = await import('../issues.js');
  const { registerCommentTools } = await import('../comments.js');
  const { registerDependencyTools } = await import('../dependencies.js');
  const { registerIssueMetadataTools } = await import('../issue-metadata.js');
  const { registerCycleTools } = await import('../cycles.js');
  const { registerMilestoneTools } = await import('../milestones.js');
  const { registerGithubRepoTools } = await import('../github-repos.js');
  const { registerSonarqubeTools } = await import('../sonarqube.js');
  const { registerSearchTools } = await import('../search.js');
  const { registerAgentRunTools } = await import('../agent-runs.js');
  registerProjectTools(mockServer);
  registerIssueDetailsTool(mockServer);
  registerIssueTools(mockServer);
  registerCommentTools(mockServer);
  registerDependencyTools(mockServer);
  registerIssueMetadataTools(mockServer);
  registerCycleTools(mockServer);
  registerMilestoneTools(mockServer);
  registerGithubRepoTools(mockServer);
  registerSonarqubeTools(mockServer);
  registerSearchTools(mockServer);
  registerAgentRunTools(mockServer);

  it.each(DESTRUCTIVE)('%s is marked destructive', (name) => {
    expect(annotations.get(name)?.destructiveHint).toBe(true);
  });

  it.each(READ_ONLY)('%s is marked read-only', (name) => {
    expect(annotations.get(name)?.readOnlyHint).toBe(true);
  });

  it('marks no other tool destructive or read-only', () => {
    const flagged = new Set([...DESTRUCTIVE, ...READ_ONLY]);
    for (const [name, a] of annotations) {
      if (!flagged.has(name)) {
        expect(a?.destructiveHint, name).toBeUndefined();
        expect(a?.readOnlyHint, name).toBeUndefined();
      }
    }
  });

  it('covers every registered tool', () => {
    expect(annotations.size).toBe(DESTRUCTIVE.length + READ_ONLY.length + 16);
  });
});
