import { z } from 'zod';
import { ApiRequestError, getToken, type McpServer, toToolText } from '@ferrlabs/mcp-core';
import { trackRequest } from '../api-base.js';

const MAX_LAUNCH_REPOS = 5;

const LAUNCH_HINTS: Readonly<Record<string, string>> = {
  ISSUE_NOT_FOUND: 'Check the ref (e.g. "FT-12"); nothing was launched.',
  ISSUE_REPOSITORIES_INVALID:
    'Pick repositories from `repositories.available` in get_agent_runs; nothing was launched.',
  AGENT_RUN_ALREADY_RUNNING: 'Follow the active run with get_agent_runs.',
  AGENT_LAUNCH_UNAVAILABLE:
    'An organization owner or admin has to connect FerrFleet and choose the agent or workflow in the FerrTrack settings.',
  TOKEN_SCOPE_REQUIRED: 'Use a token that grants the issues:write scope.',
};

async function withLaunchHints<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.code === undefined) throw error;
    const detail = [error.message, LAUNCH_HINTS[error.code]].filter(Boolean).join('. ');
    throw new Error(`${error.code} (HTTP ${error.status}): ${detail}`, { cause: error });
  }
}

function issuePath(issueRef: string, resource: string): string {
  return `/issues/${encodeURIComponent(issueRef)}/${resource}`;
}

export function registerAgentRunTools(server: McpServer) {
  server.tool(
    'launch_agent_run',
    'Start a FerrFleet agent on a FerrTrack issue, like the "Run agent" button of the issue page. This starts a real run that can push code and open pull requests. The agent or workflow is the one configured for the project (or the organization). Without `repos`, the repositories of the ticket are used, and FerrFleet picks one when the ticket lists none. Several repositories run one after the other and need a workflow target. Returns one entry per repository with its run id and status; follow it with get_agent_runs.',
    {
      issue_ref: z.string().min(1).describe('Issue ref, e.g. "FT-12"'),
      repos: z
        .array(z.string().min(1))
        .min(1)
        .max(MAX_LAUNCH_REPOS)
        .optional()
        .describe(
          "Ordered owner/name repositories for this launch only, overriding the ticket's list. Each must be linked to the issue's project.",
        ),
    },
    async ({ issue_ref, repos }) => {
      const token = await getToken();
      const launched = await withLaunchHints(() =>
        trackRequest<unknown>(issuePath(issue_ref, 'agent-runs'), {
          token,
          method: 'POST',
          body: { repos },
        }),
      );
      return {
        content: [{ type: 'text' as const, text: toToolText(launched) }],
      };
    },
  );

  server.tool(
    'get_agent_runs',
    "Read the FerrFleet agent runs of a FerrTrack issue. `runs` holds the latest run of each repository (status, terminal, run url, pr_url, started_at, finished_at) and is empty when no agent was launched. `repositories` holds the ticket's list (`repos`, `explicit`, `default`) and the `available` ones launch_agent_run accepts.",
    {
      issue_ref: z.string().min(1).describe('Issue ref, e.g. "FT-12"'),
    },
    { readOnlyHint: true },
    async ({ issue_ref }) => {
      const token = await getToken();
      const [runs, repositories] = await Promise.all(
        ['agent-runs', 'repositories'].map((resource) =>
          trackRequest<unknown>(issuePath(issue_ref, resource), { token }),
        ),
      );
      return {
        content: [{ type: 'text' as const, text: toToolText({ runs, repositories }) }],
      };
    },
  );
}
