import { z } from 'zod';
import { getToken, type McpServer, toToolText } from '@ferrlabs/mcp-core';
import { trackRequest } from '../api-base.js';
import { withMappedErrors } from './delete-errors.js';

const ISSUE_TYPES = ['BUG', 'VULNERABILITY', 'CODE_SMELL'] as const;
const SEVERITIES = ['INFO', 'MINOR', 'MAJOR', 'CRITICAL', 'BLOCKER'] as const;

const ADMIN_ERRORS: Readonly<Record<string, string>> = {
  ORG_ADMIN_REQUIRED:
    'SonarQube organization routes need a user token of an organization owner or admin. Organization tokens and connected apps are always refused. Authenticate as a user with that role.',
};

const LINK_ERRORS: Readonly<Record<string, string>> = {
  ...ADMIN_ERRORS,
  SONAR_PROJECT_NOT_FOUND:
    'SonarQube has no such project visible to the organization connection. Use a key from list_available_sonarqube_projects.',
  SONAR_LEGACY_LINK_EXISTS:
    "That project is already linked with this project's own token. Move it to the organization connection instead.",
  SONAR_PROJECT_ALREADY_LINKED:
    'That SonarQube project is already linked to another project. Check `linked_to` in list_available_sonarqube_projects.',
};

const UNLINK_ERRORS: Readonly<Record<string, string>> = {
  ...ADMIN_ERRORS,
  SONAR_LINK_NOT_FOUND:
    'That SonarQube project is not linked to this project. Check get_project_sonarqube; nothing was removed.',
};

function projectPath(projectSlug: string): string {
  return `/projects/${encodeURIComponent(projectSlug)}/sonarqube`;
}

export function registerSonarqubeTools(server: McpServer) {
  server.tool(
    'list_available_sonarqube_projects',
    'List the SonarQube projects reachable through the organization SonarQube connection: { items: [{ key, name, linked_to, suggested }], has_more }. `linked_to` names the project already holding a key. Pass `project` (slug) to get suggestions for its linked repos. Feed `key` to link_project_sonarqube. Needs an organization owner or admin user token; organization tokens get a 403.',
    {
      q: z.string().optional().describe('Search text'),
      page: z.number().int().min(1).optional().describe('Page number, from 1'),
      project: z.string().min(1).optional().describe('Project slug to mark suggested keys for'),
    },
    { readOnlyHint: true },
    async ({ q, page, project }) => {
      const token = await getToken();
      const params = new URLSearchParams();
      if (q !== undefined) params.set('q', q);
      if (page !== undefined) params.set('page', String(page));
      if (project !== undefined) params.set('project', project);
      const query = params.toString();
      const projects = await withMappedErrors(ADMIN_ERRORS, () =>
        trackRequest<unknown>(`/sonarqube/projects${query === '' ? '' : `?${query}`}`, { token }),
      );
      return { content: [{ type: 'text' as const, text: toToolText(projects) }] };
    },
  );

  server.tool(
    'get_project_sonarqube',
    "Get a FerrTrack project's SonarQube state: connection status, `links` (sonar_project_key, types, min_severity, last sync) and imported issue count.",
    {
      project_slug: z.string().min(1).describe('Project slug'),
    },
    { readOnlyHint: true },
    async ({ project_slug }) => {
      const token = await getToken();
      const view = await trackRequest<unknown>(projectPath(project_slug), { token });
      return { content: [{ type: 'text' as const, text: toToolText(view) }] };
    },
  );

  server.tool(
    'link_project_sonarqube',
    'Link a SonarQube project to a FerrTrack project and run a first sync. sonar_project_key must be a `key` returned by list_available_sonarqube_projects, not free text. types is a comma separated list of BUG, VULNERABILITY, CODE_SMELL (default "BUG,VULNERABILITY"); min_severity defaults to MAJOR. Linking an already linked key updates its filters. Needs an organization owner or admin user token; organization tokens get a 403.',
    {
      project_slug: z.string().min(1).describe('Project slug'),
      sonar_project_key: z
        .string()
        .min(1)
        .max(400)
        .describe('Key from list_available_sonarqube_projects'),
      types: z
        .string()
        .regex(
          new RegExp(`^(${ISSUE_TYPES.join('|')})(\\s*,\\s*(${ISSUE_TYPES.join('|')}))*$`),
          `types must be a comma separated list of ${ISSUE_TYPES.join(', ')}`,
        )
        .optional()
        .describe('Comma separated: BUG, VULNERABILITY, CODE_SMELL'),
      min_severity: z.enum(SEVERITIES).optional().describe('Lowest severity to import'),
    },
    async ({ project_slug, sonar_project_key, types, min_severity }) => {
      const token = await getToken();
      const result = await withMappedErrors(
        LINK_ERRORS,
        () =>
          trackRequest<unknown>(projectPath(project_slug), {
            token,
            method: 'PUT',
            body: {
              sonar_project_key,
              ...(types !== undefined && { types }),
              ...(min_severity !== undefined && { min_severity }),
            },
          }),
        { keepApiMessage: true },
      );
      return { content: [{ type: 'text' as const, text: toToolText(result) }] };
    },
  );

  server.tool(
    'unlink_project_sonarqube',
    'Unlink SonarQube from a FerrTrack project. With sonar_project_key (from get_project_sonarqube) only that link is removed; without it every SonarQube link of the project is removed. Already imported issues are kept. Removing links needs an organization owner or admin user token.',
    {
      project_slug: z.string().min(1).describe('Project slug'),
      sonar_project_key: z
        .string()
        .min(1)
        .optional()
        .describe('Key of the link to remove; omit to remove all links'),
    },
    { destructiveHint: true },
    async ({ project_slug, sonar_project_key }) => {
      const token = await getToken();
      const query =
        sonar_project_key === undefined ? '' : `?key=${encodeURIComponent(sonar_project_key)}`;
      await withMappedErrors(UNLINK_ERRORS, () =>
        trackRequest<void>(`${projectPath(project_slug)}${query}`, { token, method: 'DELETE' }),
      );
      return {
        content: [
          {
            type: 'text' as const,
            text:
              sonar_project_key === undefined
                ? `SonarQube links removed from ${project_slug}.`
                : `SonarQube link ${sonar_project_key} removed from ${project_slug}.`,
          },
        ],
      };
    },
  );
}
