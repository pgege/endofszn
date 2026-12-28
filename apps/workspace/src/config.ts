/** The workspace service's settings, from the environment. */
export const config = {
  port: Number(process.env.WORKSPACE_PORT ?? 3106),
  /** Where computers run: docker (local) or e2b (AWS). */
  provider: (process.env.WORKSPACE_PROVIDER ?? 'docker') as 'docker' | 'e2b',
  dockerImage: process.env.WORKSPACE_DOCKER_IMAGE ?? 'endofszn/workspace-computer:local',
  e2bTemplate: process.env.WORKSPACE_E2B_TEMPLATE ?? 'endofszn-computer',
  e2bDomain: process.env.E2B_DOMAIN || undefined,
  /** Hosts a computer may reach (E2B): our API and the package registry. */
  allowOut: (process.env.WORKSPACE_ALLOW_OUT ?? '').split(',').map(item => item.trim()).filter(Boolean),
  commerceUrl: (process.env.COMMERCE_URL ?? 'http://localhost:3101').replace(/\/$/, ''),
  /** The GraphQL address computers call with their command token (commerce's computer endpoint). */
  computerApi: process.env.WORKSPACE_COMPUTER_API ?? 'http://host.docker.internal:3101/api/agent/computer/graphql',
  skillsUrl: (process.env.SKILLS_URL ?? 'http://localhost:3103').replace(/\/$/, ''),
  databaseUrl: process.env.WORKSPACE_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5434/endofszn',
  /** Descriptions and file markers for Vendure's operations (shared with commerce's docs check). */
  overlayPath: process.env.WORKSPACE_OVERLAY ?? '../commerce/graphql-overlay.yaml',
  internalKey: process.env.COMMERCE_INTERNAL_KEY ?? '',
  gatewayKey: process.env.GATEWAY_API_KEY || undefined,
};
