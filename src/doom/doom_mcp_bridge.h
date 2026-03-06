// DESCRIPTION:
//     MCP (Model Context Protocol) bridge for Doom - header file
//

#ifndef __DOOM_MCP_BRIDGE_H__
#define __DOOM_MCP_BRIDGE_H__

// Initialize the MCP server
void MCP_Init(void);

// Shutdown the MCP server
void MCP_Shutdown(void);

// Update function called from game loop
void MCP_Update(void);

#endif // __DOOM_MCP_BRIDGE_H__