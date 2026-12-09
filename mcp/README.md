# FerrTrack MCP

FerrTrack as Model Context Protocol server, so an AI assistant can drive it.

[![npm @ferrtrack/mcp](https://img.shields.io/npm/v/@ferrtrack/mcp)](https://www.npmjs.com/package/@ferrtrack/mcp)

## Quick start

Add to your MCP client configuration (Claude Code, Cursor, etc.):

```json
{
  "mcpServers": {
    "ferrtrack": { "command": "npx", "args": ["-y", "@ferrtrack/mcp"] }
  }
}
```

The first tool call that needs auth opens a browser for an OAuth loopback flow and saves the token. To skip it (CI, headless), set `FERRLABS_API_TOKEN`. Details in the [FerrLabs MCP README](https://github.com/FerrLabs/FerrLabs/blob/main/packages/mcp/README.md#how-auth-resolution-works).

## Tools

Tools marked **destructive** are irreversible or high-impact. MCP clients should gate them behind a confirmation.

### `@ferrtrack/mcp`

| Tool                                                                                                                 | Notes                                                                      |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `list_track_projects`, `get_project`, `create_project`, `update_project`                                             | projects                                                                   |
| `list_track_issues`, `get_issue`, `create_issue`, `update_issue`, `delete_issue`, `list_issue_links`                 | issues, planning fields (`null` clears); `delete_issue` is **destructive** |
| `list_issue_comments`, `create_issue_comment`, `update_issue_comment`, `delete_issue_comment`                        | `delete_issue_comment` is **destructive**                                  |
| `get_issue_metadata`, `set_issue_metadata`                                                                           | per-issue key/value metadata, hidden from the issue                        |
| `list_issue_dependencies`, `add_issue_dependency`, `delete_issue_dependency`                                         | blocking dependencies; `delete_issue_dependency` is **destructive**        |
| `list_available_github_repos`, `list_project_github_repos`, `link_project_github_repo`, `unlink_project_github_repo` | GitHub repo links; `unlink_project_github_repo` is **destructive**         |
| `list_available_sonarqube_projects`, `get_project_sonarqube`, `link_project_sonarqube`, `unlink_project_sonarqube`   | SonarQube links; `unlink_project_sonarqube` is **destructive**             |
| `list_cycles`, `create_cycle`, `update_cycle`, `delete_cycle`, `list_cycle_issues`, `plan_next_cycle`                | `delete_cycle` is **destructive**                                          |
| `list_milestones`, `create_milestone`, `update_milestone`, `delete_milestone`                                        | `delete_milestone` is **destructive**                                      |
| `list_track_users`, `search_track`                                                                                   | read                                                                       |
| `launch_agent_run`, `get_agent_runs`                                                                                 | run a FerrFleet agent on an issue and follow it                            |

`delete_issue` hard-deletes an issue (`DELETE /issues/{ref}/permanent`) and is permanent, unlike closing it. It needs an organization owner or admin authenticated as a user: organization tokens and connected apps always get `ORG_ADMIN_REQUIRED`. `delete_issue_comment` is allowed for the comment author or an owner or admin, and organization tokens can only delete comments they posted. Both map the API error codes (`ORG_ADMIN_REQUIRED`, `TOKEN_SCOPE_REQUIRED`, `ISSUE_NOT_FOUND`, `COMMENT_NOT_FOUND`, `COMMENT_NOT_OWNER`, `IDENTITY_PLANE_UNAVAILABLE`) to explanatory errors.

`get_issue_metadata` returns `items` (key, `namespace`, `managed_by`, JSON value, `writer` with `kind` of `user` or `integration`, `created_at`, `updated_at`), `size_bytes`, `limit_bytes` and `can_delete`. `set_issue_metadata` takes `issue_ref`, `set` (an object of key to JSON value) and `delete` (an array of keys) and applies them atomically, returning the metadata after the change. Keys are lowercase and namespaced (`ferrfleet.triage.fingerprint`), matching `^[a-z0-9]+(\.[a-z0-9_-]+)+$`, at most 64 characters; values are at most 4 KiB each and 16 KiB per issue; `null` is not a value (use `delete`), and a key cannot be in both. Never store secrets in metadata: anyone who can read the issue can read it. Writes need the same permission as editing the issue; the namespaces `ferrfleet.`, `github.` and `import.` can only be set with an organization token (anyone who can edit can still delete them). The API codes `METADATA_KEY_INVALID`, `METADATA_VALUE_TOO_LARGE`, `METADATA_TOTAL_TOO_LARGE`, `METADATA_TOO_MANY_KEYS`, `METADATA_EMPTY_PATCH`, `METADATA_NAMESPACE_RESERVED`, `ISSUE_NOT_FOUND` and `TOKEN_SCOPE_REQUIRED` map to explanatory errors. Metadata needs the FerrTrack API that ships `/issues/{ref}/metadata` (FerrTrack-Cloud).

`link_project_github_repo` and `link_project_sonarqube` take values returned by `list_available_github_repos` (`full_name`, split into `owner` and `repo`) and `list_available_sonarqube_projects` (`key`), not free text. The SonarQube organization routes (`list_available_sonarqube_projects`, `link_project_sonarqube`, and unlinking an existing link) need a user token of an organization owner or admin: organization tokens and connected apps get `ORG_ADMIN_REQUIRED`. `unlink_project_sonarqube` without `sonar_project_key` removes every SonarQube link of the project. These need the FerrTrack API routes `/org/github-app/repositories`, `/projects/{slug}/github/repos`, `/sonarqube/projects` and `/projects/{slug}/sonarqube` (FerrTrack-Cloud).

`list_issue_dependencies` returns `blocks` and `blocked_by` as arrays of `{ id, ref, title, status }`; `id` is the edge id. `add_issue_dependency` takes `issue_ref`, `relation` (`blocks`: `issue_ref` blocks `other_ref`; `blocked_by`: `other_ref` blocks `issue_ref`) and `other_ref`, and maps `DEP_SELF`, `DEP_CYCLE`, `DEP_EXISTS` and `ISSUE_NOT_FOUND` to explanatory errors. `delete_issue_dependency` takes `issue_ref` (either end) and the edge `dependency_id`, and maps `DEP_NOT_FOUND`. The API cannot create links to pull requests or non-FerrTrack issues: `list_issue_links` is read only because links are written by the GitHub webhook.

`launch_agent_run` takes `issue_ref` and an optional `repos` (1 to 5 `owner/name` linked to the issue's project, in order) and starts the agent or workflow configured for the project or the organization in the FerrTrack settings, like "Run agent" on the issue page. Without `repos` the ticket's repositories are used. It returns `runs` (`repo`, `run_id` or `workflow_run_id`, `status`). The API allows 5 launches in a burst, then one every 12 seconds. API errors (`ISSUE_REPOSITORIES_INVALID`, `AGENT_RUN_ALREADY_RUNNING`, `AGENT_LAUNCH_UNAVAILABLE`, `AGENT_LAUNCH_REJECTED`, `AGENT_LAUNCH_FORBIDDEN` and upstream failures) keep their code and message. `get_agent_runs` returns `runs`, the latest run per repository (`status`, `terminal`, `url`, `pr_url`, `started_at`, `finished_at`), and `repositories` (`repos`, `explicit`, `default`, `available`).

`list_track_issues` returns open issues only unless `status` is `closed` or `all`, as compact rows (`ref`, `title`, `status`, `assignee_id`, `priority`, `updated_at`). It pages with `limit` and `offset`: while `has_more` is true, call again with `offset` set to `next_offset`. `total` is the count of issues matching the filters across all pages, taken from the API's `X-Total-Count` header; it is omitted when the header is missing or not a number. A page that would exceed the response size limit is cut at a row boundary and says so in `notice`.

## Resources and prompts

| Kind     | Name                                | What it does                                                                                                  |
| -------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Resource | `ferrtrack://project/{slug}/issues` | open issues in one project; projects enumerate themselves, so a client can browse them                        |
| Prompt   | `triage_backlog`                    | walks a project's open issues and proposes a decision per issue, grouped by action, without applying anything |

## Configuration

| Variable                | Description                                                             | Default                     |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------- |
| `FERRTRACK_API_URL`     | Base URL for the FerrTrack API (`@ferrtrack/mcp`).                      | `https://api.ferrtrack.com` |
| `FERRTRACK_API_VERSION` | Contract version sent as `x-ferrtrack-api-version` by `@ferrtrack/mcp`. | `2026-08-04`                |

Shared variables (token, OAuth, host allowlist, HTTP transport, output cap) are read by [`@ferrlabs/mcp-core`](https://github.com/FerrLabs/FerrLabs/tree/main/packages/mcp-core) and documented in the [FerrLabs MCP README](https://github.com/FerrLabs/FerrLabs/blob/main/packages/mcp/README.md#configuration).

## Development

```bash
cd mcp
pnpm install
pnpm build
pnpm test
pnpm smoke
```

`pnpm smoke` boots each server over stdio and checks the handshake and the advertised tools.

## License

Mozilla Public License 2.0, see [LICENSE](../LICENSE).
