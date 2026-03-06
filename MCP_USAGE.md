# Doom MCP Server Usage Guide

This document describes how to use the Model Context Protocol (MCP) server integration for Chocolate Doom, which allows external tools (like Claude Code) to interact with the game in real-time.

## Overview

The MCP integration consists of three components:

1. **C Bridge** (`doom_mcp_bridge.c/h`) - Exposes Doom game state via Unix socket
2. **TypeScript MCP Server** (`mcp-server/`) - Implements MCP protocol for Claude Code
3. **Test Client** (`test_mcp.c`) - Simple test program for validation

## Quick Start

### 1. Build Doom with MCP Support

```bash
cd build
make -j4
```

The MCP bridge is automatically included in the build.

### 2. Start Doom with MCP Enabled

```bash
cd build/src
./chocolate-doom -mcp -warp 1 1
```

You should see:
```
MCP: Initializing Model Context Protocol server
MCP: Server listening on /tmp/doom-mcp.sock
```

### 3. Build and Run MCP Server (Optional)

If you have Node.js setup:
```bash
cd mcp-server
npm install
npm run build
npm start
```

### 4. Test Communication

Using the test client:
```bash
./test_mcp
```

## Available Resources (Read Operations)

Access these via the MCP protocol or direct socket communication:

### Player Status (`player_status`)
```json
{
  "health": 100,
  "armor": 0,
  "armorType": 0,
  "position": {
    "x": 1056,
    "y": -3616,
    "z": 0,
    "angle": 90
  },
  "weapons": {
    "current": "pistol",
    "owned": ["fist", "pistol"]
  },
  "ammo": {
    "bullets": 50,
    "shells": 0,
    "cells": 0,
    "rockets": 0
  },
  "keys": {
    "blue": false,
    "yellow": false,
    "red": false
  },
  "cheats": {
    "godMode": false,
    "noClip": false
  }
}
```

### Level Info (`level_info`)
```json
{
  "episode": 1,
  "map": 1,
  "name": "E1M1",
  "enemiesAlive": 15,
  "totalEnemies": 15,
  "itemsCollected": 0,
  "totalItems": 23,
  "secretsFound": 0,
  "totalSecrets": 2
}
```

### Game Stats (`game_stats`)
```json
{
  "killCount": 0,
  "itemCount": 0,
  "secretCount": 0,
  "gameTime": 35000,
  "levelTime": 35000,
  "deaths": 0
}
```

### Entity List (`entity_list`)
```json
[
  {
    "id": 140582374428400,
    "type": 3004,
    "x": 1024,
    "y": -3552,
    "z": 0,
    "angle": 270,
    "health": 20,
    "flags": 4194825,
    "category": "monster"
  }
]
```

## Available Tools (Write Operations)

Execute these commands via MCP tools or direct socket communication:

### Warp (`warp`)
Change to a different level:
```json
{
  "command": "warp",
  "params": {
    "episode": 1,
    "map": 2
  }
}
```

### Give Items (`give`)
Give weapons, ammo, health, armor, or keys:
```json
{
  "command": "give",
  "params": {
    "type": "weapons",
    "all": true
  }
}
```

Types: `"weapons"`, `"ammo"`, `"health"`, `"armor"`, `"keys"`

### Toggle God Mode (`god`)
```json
{
  "command": "god"
}
```

### Toggle Noclip (`noclip`)
```json
{
  "command": "noclip"
}
```

### Teleport (`teleport`)
Move player to coordinates:
```json
{
  "command": "teleport",
  "params": {
    "x": 1024,
    "y": -3552,
    "z": 0
  }
}
```

### Quick Save/Load (`quicksave`/`quickload`)
```json
{
  "command": "quicksave"
}
```

```json
{
  "command": "quickload"
}
```

### Spawn Entity (`spawn`)
```json
{
  "command": "spawn",
  "params": {
    "type": "monster",
    "x": 1024,
    "y": -3552,
    "z": 0
  }
}
```
*(Note: Currently returns success but spawning is not fully implemented)*

## Direct Socket Communication

You can communicate directly with the Unix socket at `/tmp/doom-mcp.sock`:

```c
#include <sys/socket.h>
#include <sys/un.h>

int sock = socket(AF_UNIX, SOCK_STREAM, 0);
struct sockaddr_un addr = {0};
addr.sun_family = AF_UNIX;
strcpy(addr.sun_path, "/tmp/doom-mcp.sock");

connect(sock, (struct sockaddr*)&addr, sizeof(addr));

char cmd[] = "{\"command\":\"player_status\"}";
write(sock, cmd, strlen(cmd));

char response[4096];
int bytes = read(sock, response, sizeof(response));
```

## MCP Protocol Integration

When using with Claude Code or other MCP clients:

### Resources
- `doom://player/status` - Current player state
- `doom://level/info` - Level information
- `doom://game/stats` - Game statistics
- `doom://entities/list` - All game entities

### Tools
- `warp` - Change levels
- `give` - Grant items/weapons
- `god` - Toggle god mode
- `noclip` - Toggle noclip
- `teleport` - Move player
- `spawn` - Create entities

### Prompts
- `test-mode` - Setup E1M1 with all weapons
- `debug-position` - Show player coordinates
- `monster-count` - Count enemies by type

## Example Claude Code Session

```bash
# Get current player status
> Read from doom://player/status

# Warp to E1M2
> Use warp tool with episode=1, map=2

# Give all weapons and enable god mode
> Use give tool with type="weapons", all=true
> Use god tool

# Get level information
> Read from doom://level/info

# Teleport to a different location
> Use teleport tool with x=2048, y=-1024

# List all entities in level
> Read from doom://entities/list
```

## Troubleshooting

### Socket Connection Issues
- Ensure Doom is running with `-mcp` flag
- Check that `/tmp/doom-mcp.sock` exists
- Verify socket permissions

### Build Issues
- Make sure all dependencies are installed
- Check that pthread is available
- Verify C99 compiler support

### Game State Access
- Commands are processed in separate thread but game state access is mutex-protected
- Some commands (like warp) are queued for main thread execution
- Player must be initialized before most commands work

## Architecture Notes

- **Thread Safety**: The MCP bridge uses pthread mutexes to safely access game state
- **JSON Protocol**: Simple request/response format for cross-language compatibility
- **Unix Sockets**: Fast IPC mechanism between MCP server and Doom
- **Non-blocking**: Game continues running normally while serving MCP requests

## Future Enhancements

Potential improvements for future versions:
- Full entity spawning implementation
- More sophisticated save/load system
- Real-time game state streaming
- Multiplayer MCP support
- Extended cheat commands
- WAD file manipulation