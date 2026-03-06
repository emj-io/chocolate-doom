# Doom MCP Server

MCP (Model Context Protocol) server for Chocolate Doom that exposes game state and allows external control.

## Features

- **Real-time game state access**: Player status, level info, statistics, entity list
- **Game control commands**: Warp levels, give items/weapons, toggle cheats, teleport
- **Standard MCP protocol**: Compatible with Claude Code and other MCP clients
- **Comprehensive testing**: Full test suite with Jest

## Quick Start

### 1. Install Dependencies

```bash
cd mcp-server
npm install
```

### 2. Build the Server

```bash
npm run build
```

### 3. Start Doom with MCP Support

```bash
cd ../build/src
./chocolate-doom -mcp -warp 1 1
```

### 4. Connect with MCP Client

The server creates a Unix socket at `/tmp/doom-mcp.sock` that MCP clients can connect to.

## Available Resources

- `doom://player/status` - Player health, armor, weapons, position
- `doom://level/info` - Current level, enemies, items, secrets
- `doom://game/stats` - Kill count, time, statistics
- `doom://entities/list` - All active game objects

## Available Tools

- `warp` - Change level (e.g., warp to E1M1)
- `give` - Give health, armor, weapons, ammo, keys
- `god` - Toggle god mode
- `noclip` - Toggle noclip mode
- `teleport` - Move player to coordinates
- `spawn` - Spawn entities at location
- `quicksave`/`quickload` - Save/load game state

## Claude Code Setup

To use this MCP server with Claude Code, copy `.mcp.json.template` from the repo root to `.mcp.json` and update the path:

```bash
cp .mcp.json.template .mcp.json
# Edit .mcp.json and replace /path/to/chocolate-doom with the actual repo path
```

Then build the server first:

```bash
cd mcp-server
npm install
npm run build
```

## Example Usage with Claude Code

```bash
# Get player status
> resource://doom://player/status

# Warp to level 1-1
> tool://warp {"episode": 1, "map": 1}

# Give all weapons
> tool://give {"type": "weapons", "all": true}

# Enable god mode
> tool://god {"enabled": true}
```

## Development

### Run Tests

```bash
npm test
npm run test:watch    # Watch mode
npm run test:coverage # Coverage report
```

### Development Mode

```bash
npm run dev
```

## Architecture

- **TypeScript MCP Server**: Implements MCP protocol using `@modelcontextprotocol/sdk`
- **Unix Socket IPC**: Fast communication between MCP server and Doom
- **Thread-safe C Bridge**: `doom_mcp_bridge.c` safely exposes game state
- **JSON Protocol**: Simple request/response format for commands

## Testing Without Doom

The MCP server includes mock data for testing without a running Doom instance. This allows you to test the MCP interface and develop client applications independently.