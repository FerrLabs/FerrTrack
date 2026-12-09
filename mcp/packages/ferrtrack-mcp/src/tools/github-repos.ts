import { z } from 'zod';
import { getToken, type McpServer, toToolText } from '@ferrlabs/mcp-core';
import { trackRequest } from '../api-base.js';
import { withMappedErrors } from './delete-errors.js';

const SYNC_DIRECTIONS = ['inbound', 'outbound', 'bidirectional'] as const;

const LINK_ERRORS: Readonly<Record<string, string>> = {
  GITHUB_OWNER_NOT_CLAIMED:
    'That GitHub account is covered by an installation claimed by another organization. Pick an owner and repo from list_available_github_repos.',
  GITHUB_REPO_ALREADY_CONNECTED: 'That repo is already connected to this project. Nothing changed.',
  VALIDATION:
    'owner or repo is invalid. Use the values from list_available_github_repos (full_name is "owner/repo").',
};

const UNLINK_ERRORS: Readonly<Record<string, string>> = {
  GITHUB_REPO_NOT_FOUND:
    'No repo with that id on this project. Use an id from list_project_github_repos; nothing was removed.',
};

function projectPath(projectSlug: string): string {
  return `/projects/${encodeURIComponent(projectSlug)}/github/repos`;
}

export function registerGithubRepoTools(server: McpServer) {
  server.tool(
    'list_available_github_repos',
    'List the GitHub repositories the organization\'s GitHub App installation can see. Returns `configured`, `installed`, `install_url`, `incomplete` and `repositories` ({ full_name, private }). Feed `full_name` ("owner/repo", split into owner and repo) to link_project_github_repo.',
    {},
    { readOnlyHint: true },
    async () => {
      const token = await getToken();
      const available = await trackRequest<unknown>('/org/github-app/repositories', { token });
      return { content: [{ type: 'text' as const, text: toToolText(available) }] };
    },
  );

  server.tool(
    'list_project_github_repos',
    'List the GitHub repos linked to a FerrTrack project. Each entry has the link `id` that unlink_project_github_repo takes.',
    {
      project_slug: z.string().min(1).describe('Project slug'),
    },
    { readOnlyHint: true },
    async ({ project_slug }) => {
      const token = await getToken();
      const repos = await trackRequest<unknown[]>(projectPath(project_slug), { token });
      return { content: [{ type: 'text' as const, text: toToolText(repos) }] };
    },
  );

  server.tool(
    'link_project_github_repo',
    'Link a GitHub repo to a FerrTrack project. owner and repo must come from list_available_github_repos (split its `full_name`), not free text. sync_direction defaults to "inbound". Returns the created link.',
    {
      project_slug: z.string().min(1).describe('Project slug'),
      owner: z
        .string()
        .min(1)
        .describe('Owner part of a full_name from list_available_github_repos'),
      repo: z.string().min(1).describe('Repo part of a full_name from list_available_github_repos'),
      sync_direction: z
        .enum(SYNC_DIRECTIONS)
        .optional()
        .describe('"inbound" (default), "outbound" or "bidirectional"'),
    },
    async ({ project_slug, owner, repo, sync_direction }) => {
      const token = await getToken();
      const link = await withMappedErrors(
        LINK_ERRORS,
        () =>
          trackRequest<unknown>(projectPath(project_slug), {
            token,
            method: 'POST',
            body: { owner, repo, ...(sync_direction !== undefined && { sync_direction }) },
          }),
        { keepApiMessage: true },
      );
      return { content: [{ type: 'text' as const, text: toToolText(link) }] };
    },
  );

  server.tool(
    'unlink_project_github_repo',
    'Unlink a GitHub repo from a FerrTrack project by link id (from list_project_github_repos). The repo itself is untouched and can be linked again with link_project_github_repo.',
    {
      project_slug: z.string().min(1).describe('Project slug'),
      repo_id: z.string().min(1).describe('Link id from list_project_github_repos'),
    },
    { destructiveHint: true },
    async ({ project_slug, repo_id }) => {
      const token = await getToken();
      await withMappedErrors(UNLINK_ERRORS, () =>
        trackRequest<void>(`${projectPath(project_slug)}/${encodeURIComponent(repo_id)}`, {
          token,
          method: 'DELETE',
        }),
      );
      return { content: [{ type: 'text' as const, text: `GitHub repo link ${repo_id} removed.` }] };
    },
  );
}
