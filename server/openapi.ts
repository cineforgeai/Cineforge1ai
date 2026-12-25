import { MCP_TOOL_CATALOG } from './mcp';
import { ALL_SCOPES } from './store';

export function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'CINEFORGE AI Studio & Remote MCP API',
      version: '1.0.0',
      description:
        'Private AI Cinematic Production Studio REST API and Remote Model Context Protocol (MCP) server documentation for ChatGPT and Claude integrations.',
    },
    servers: [
      {
        url: baseUrl,
        description: 'CINEFORGE AI Studio Server',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Scoped CINEFORGE API token (cf_...) or OAuth 2.0 access token (cfoa_...).',
        },
        oauth2: {
          type: 'oauth2',
          flows: {
            authorizationCode: {
              authorizationUrl: `${baseUrl}/oauth/authorize`,
              tokenUrl: `${baseUrl}/oauth/token`,
              scopes: Object.fromEntries(
                ALL_SCOPES.filter((s) => s !== 'admin').map((s) => [s, `Access scope: ${s}`])
              ),
            },
          },
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                retryable: { type: 'boolean' },
              },
              required: ['code', 'message', 'retryable'],
            },
          },
        },
      },
    },
    paths: {
      '/api/health': {
        get: {
          summary: 'Health check and studio capability summary',
          responses: { '200': { description: 'Server status, MCP endpoint URL, and capabilities' } },
        },
      },
      '/mcp': {
        post: {
          summary: 'Remote Model Context Protocol (MCP) Streamable HTTP endpoint',
          security: [{ bearerAuth: [] }, { oauth2: [] }],
          description:
            'JSON-RPC 2.0 over Streamable HTTP (stateless POST mode). Exposes all CINEFORGE AI tools listed in x-mcp-tools.',
          responses: {
            '200': { description: 'MCP JSON-RPC response' },
            '401': { description: 'Missing, expired, or revoked Bearer token' },
            '429': { description: 'Rate limit exceeded' },
          },
        },
      },
      '/api/v1/projects': {
        get: {
          summary: 'List projects',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'includeArchived', in: 'query', schema: { type: 'boolean' } },
            { name: 'genre', in: 'query', schema: { type: 'string' } },
            { name: 'query', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'List of projects' } },
        },
        post: {
          summary: 'Create project',
          security: [{ bearerAuth: [] }],
          responses: { '201': { description: 'Created project' } },
        },
      },
      '/api/v1/projects/{projectId}': {
        get: {
          summary: 'Get project details',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Project detail' }, '404': { description: 'Not found' } },
        },
        patch: {
          summary: 'Update project metadata',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Updated project' } },
        },
      },
      '/api/v1/projects/{projectId}/archive': {
        post: {
          summary: 'Archive or restore a project',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Updated archive state' } },
        },
      },
      '/api/v1/projects/{projectId}/series-bible': {
        post: {
          summary: 'Generate Series Bible with Gemini AI',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Generated Series Bible' } },
        },
      },
      '/api/v1/projects/{projectId}/episodes/{episodeNumber}/script': {
        get: {
          summary: 'Get episode screenplay and breakdown',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'episodeNumber', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Episode script' } },
        },
        post: {
          summary: 'Generate episode script with Gemini AI',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'episodeNumber', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Generated episode script' } },
        },
        put: {
          summary: 'Update episode screenplay scenes',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'episodeNumber', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Updated script' } },
        },
      },
      '/api/v1/projects/{projectId}/episodes/{episodeNumber}/export': {
        get: {
          summary: 'Export JSON production bundle for an episode',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'episodeNumber', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Episode production bundle' } },
        },
      },
      '/api/v1/projects/{projectId}/storyboards': {
        get: {
          summary: 'Get project storyboards',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Storyboard shots' } },
        },
        post: {
          summary: 'Generate storyboard shot breakdown',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Generated shots' } },
        },
      },
      '/api/v1/characters': {
        get: { summary: 'List characters', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Characters list' } } },
        post: { summary: 'Create character', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created character' } } },
      },
      '/api/v1/locations': {
        get: { summary: 'List location profiles', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Locations list' } } },
        post: { summary: 'Create location profile', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created location' } } },
      },
      '/api/v1/locations/{locationId}/research': {
        post: {
          summary: 'Run web-grounded location research',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'locationId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Grounded research results' } },
        },
      },
      '/api/v1/jobs/{jobId}': {
        get: {
          summary: 'Get production job status',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Job status' } },
        },
      },
      '/api/v1/jobs/{jobId}/cancel': {
        post: {
          summary: 'Cancel production job',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Cancellation result' } },
        },
      },
      '/api/v1/media': {
        get: {
          summary: 'List studio media and references',
          security: [{ bearerAuth: [] }],
          responses: { '200': { description: 'Media items' } },
        },
      },
    },
    'x-mcp-tools': MCP_TOOL_CATALOG,
  };
}
