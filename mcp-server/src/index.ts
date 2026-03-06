import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { DoomGameState } from './doom-state.js';
import { DoomCommands } from './doom-commands.js';

// Parse command line arguments and environment variables
function parseArgs(): { socketPath: string; showHelp: boolean } {
  const args = process.argv.slice(2);
  let socketPath = './doom-mcp.sock'; // Default to match C server default
  let showHelp = false;

  // Check environment variable first
  if (process.env.DOOM_SOCKET_PATH) {
    socketPath = process.env.DOOM_SOCKET_PATH;
  }

  // Parse command line arguments
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--help' || args[i] === '-h') {
      showHelp = true;
    } else if (args[i] === '--socket-path' && i + 1 < args.length) {
      socketPath = args[i + 1];
      i++; // Skip next argument
    } else if (args[i].startsWith('--socket-path=')) {
      socketPath = args[i].substring('--socket-path='.length);
    }
  }

  return { socketPath, showHelp };
}

function showHelp(): void {
  console.log(`
Doom MCP Server - Model Context Protocol server for Chocolate Doom

USAGE:
    npm start [OPTIONS]

OPTIONS:
    --socket-path PATH    Unix socket path for communication with Doom
                         (default: ./doom-mcp.sock)
    --help, -h           Show this help message

ENVIRONMENT VARIABLES:
    DOOM_SOCKET_PATH     Override default socket path

EXAMPLES:
    npm start
        Start server with default socket path (./doom-mcp.sock)

    npm start -- --socket-path /tmp/custom-doom.sock
        Start server with custom socket path

    DOOM_SOCKET_PATH=/tmp/my-doom.sock npm start
        Start server using environment variable for socket path

The server provides MCP tools and resources for:
- Reading player status, level info, game stats, and entity lists
- Executing game commands (warp, give items, toggle cheats, teleport)
- Pre-defined prompts for common game scenarios
`);
}

const { socketPath, showHelp: shouldShowHelp } = parseArgs();

if (shouldShowHelp) {
  showHelp();
  process.exit(0);
}

const DOOM_SOCKET_PATH = socketPath;

class DoomMCPServer {
  private server: Server;
  private gameState: DoomGameState;
  private commands: DoomCommands;

  constructor() {
    this.server = new Server(
      {
        name: 'doom-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          resources: {},
          tools: {},
          prompts: {},
        },
      }
    );

    this.gameState = new DoomGameState(DOOM_SOCKET_PATH);
    this.commands = new DoomCommands(DOOM_SOCKET_PATH);

    this.setupHandlers();
  }

  private setupHandlers() {
    // List available resources
    this.server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: [
        {
          uri: 'doom://player/status',
          name: 'Player Status',
          description: 'Current player health, armor, ammo, and position',
        },
        {
          uri: 'doom://level/info',
          name: 'Level Info',
          description: 'Current level, enemies, items, and secrets',
        },
        {
          uri: 'doom://game/stats',
          name: 'Game Statistics',
          description: 'Kill count, item count, secret count, and time',
        },
        {
          uri: 'doom://entities/list',
          name: 'Entity List',
          description: 'All active game objects (monsters, items, projectiles)',
        },
      ],
    }));

    // Read resource data
    this.server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const uri = request.params.uri;

      try {
        let contents;
        switch (uri) {
          case 'doom://player/status':
            contents = await this.gameState.getPlayerStatus();
            break;
          case 'doom://level/info':
            contents = await this.gameState.getLevelInfo();
            break;
          case 'doom://game/stats':
            contents = await this.gameState.getGameStats();
            break;
          case 'doom://entities/list':
            contents = await this.gameState.getEntityList();
            break;
          default:
            throw new Error(`Unknown resource: ${uri}`);
        }

        return {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(contents, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri,
              mimeType: 'text/plain',
              text: `Error: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
        };
      }
    });

    // List available tools
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'warp',
          description: 'Warp to a specific level',
          inputSchema: {
            type: 'object',
            properties: {
              episode: { type: 'number', minimum: 1, maximum: 4 },
              map: { type: 'number', minimum: 1, maximum: 9 },
            },
            required: ['episode', 'map'],
          },
        },
        {
          name: 'give',
          description: 'Give items, weapons, or ammo to player',
          inputSchema: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['health', 'armor', 'weapons', 'ammo', 'keys'] },
              amount: { type: 'number' },
              all: { type: 'boolean' },
            },
            required: ['type'],
          },
        },
        {
          name: 'god',
          description: 'Toggle god mode',
          inputSchema: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
            },
          },
        },
        {
          name: 'noclip',
          description: 'Toggle noclip mode',
          inputSchema: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
            },
          },
        },
        {
          name: 'teleport',
          description: 'Teleport player to coordinates',
          inputSchema: {
            type: 'object',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              z: { type: 'number' },
            },
            required: ['x', 'y'],
          },
        },
        {
          name: 'spawn',
          description: 'Spawn an entity at coordinates',
          inputSchema: {
            type: 'object',
            properties: {
              type: { type: 'string' },
              x: { type: 'number' },
              y: { type: 'number' },
              z: { type: 'number' },
            },
            required: ['type', 'x', 'y'],
          },
        },
      ],
    }));

    // Execute tools
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      if (!args) {
        throw new Error(`Missing arguments for tool: ${name}`);
      }

      try {
        let result;
        switch (name) {
          case 'warp':
            result = await this.commands.warp(args.episode as number, args.map as number);
            break;
          case 'give':
            result = await this.commands.give(args.type as string, args.amount as number, args.all as boolean);
            break;
          case 'god':
            result = await this.commands.toggleGodMode(args.enabled as boolean | undefined);
            break;
          case 'noclip':
            result = await this.commands.toggleNoclip(args.enabled as boolean | undefined);
            break;
          case 'teleport':
            result = await this.commands.teleport(args.x as number, args.y as number, args.z as number);
            break;
          case 'spawn':
            result = await this.commands.spawn(args.type as string, args.x as number, args.y as number, args.z as number);
            break;
          default:
            throw new Error(`Unknown tool: ${name}`);
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: 'text',
              text: `Error: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    });

    // List prompts
    this.server.setRequestHandler(ListPromptsRequestSchema, async () => ({
      prompts: [
        {
          name: 'test-mode',
          description: 'Quick test setup: E1M1 with all weapons',
        },
        {
          name: 'debug-position',
          description: 'Show current player position and angle',
        },
        {
          name: 'monster-count',
          description: 'Count all active monsters by type',
        },
      ],
    }));

    // Get prompt
    this.server.setRequestHandler(GetPromptRequestSchema, async (request) => {
      const { name } = request.params;

      switch (name) {
        case 'test-mode':
          return {
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Set up test mode: warp to E1M1, give all weapons and ammo, enable god mode',
                },
              },
            ],
          };
        case 'debug-position':
          return {
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Show the current player position, angle, and velocity',
                },
              },
            ],
          };
        case 'monster-count':
          return {
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Count all active monsters in the current level, grouped by type',
                },
              },
            ],
          };
        default:
          throw new Error(`Unknown prompt: ${name}`);
      }
    });
  }

  async start() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error(`Doom MCP Server started on socket: ${DOOM_SOCKET_PATH}`);
  }
}

// Start the server
const server = new DoomMCPServer();
server.start().catch(console.error);