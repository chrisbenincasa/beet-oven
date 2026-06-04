import { serve } from '@hono/node-server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import pino from 'pino';
import { createLibrarySource, createListeningSource } from './adapters/factory.js';
import { loadConfig } from './config.js';
import { createDatabase, migrateDatabase } from './db/database.js';
import { registerLibraryTools } from './tools/library.js';
import { registerListeningTools } from './tools/listening.js';

const logger = pino({ name: 'music-mcp' });

const config = loadConfig();
const db = createDatabase(config.dbPath, logger);
migrateDatabase(db, logger);

const librarySource = config.library.dbPath ? createLibrarySource(config, logger) : undefined;
const listeningSource = createListeningSource(config, logger);

const mcp = new McpServer({ name: 'music-mcp', version: '0.1.0' }, { capabilities: { tools: {} } });

registerLibraryTools(mcp, db, config, logger, librarySource);
registerListeningTools(mcp, db, logger, listeningSource);

const app = new Hono();

app.use(
	'*',
	cors({
		origin: '*',
		allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
		allowHeaders: ['Content-Type', 'mcp-session-id', 'Last-Event-ID', 'mcp-protocol-version'],
		exposeHeaders: ['mcp-session-id', 'mcp-protocol-version'],
	}),
);

const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();

app.all('/mcp', async (c) => {
	const sessionId = c.req.header('mcp-session-id');

	if (c.req.method === 'GET' || (c.req.method === 'POST' && !sessionId)) {
		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: () => crypto.randomUUID(),
			onsessioninitialized: (id) => {
				sessions.set(id, transport);
				logger.info({ sessionId: id }, 'MCP session initialized');
			},
		});

		transport.onclose = () => {
			const id = [...sessions.entries()].find(([_, t]) => t === transport)?.[0];
			if (id) {
				sessions.delete(id);
				logger.info({ sessionId: id }, 'MCP session closed');
			}
		};

		await mcp.connect(transport);
		return transport.handleRequest(c.req.raw);
	}

	if (sessionId) {
		const transport = sessions.get(sessionId);
		if (!transport) {
			return c.json({ error: 'Unknown session' }, 404);
		}
		return transport.handleRequest(c.req.raw);
	}

	return c.json({ error: 'Missing session ID' }, 400);
});

app.get('/health', (c) => c.json({ status: 'ok', version: '0.1.0' }));

serve({ fetch: app.fetch, port: config.mcpPort }, (info) => {
	logger.info({ port: info.port }, 'music-mcp server started');
});
