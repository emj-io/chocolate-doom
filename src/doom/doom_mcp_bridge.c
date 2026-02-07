// DESCRIPTION:
//     MCP (Model Context Protocol) bridge for Doom
//     Provides IPC interface for external tools to interact with game state
//

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <pthread.h>
#include <errno.h>

#include <cjson/cjson.h>

#include "doomdef.h"
#include "doomstat.h"
#include "d_player.h"
#include "g_game.h"
#include "p_local.h"
#include "p_saveg.h"
#include "info.h"
#include "m_fixed.h"
#include "../m_argv.h"
#include "doom_mcp_bridge.h"

#define MCP_DEFAULT_SOCKET_PATH "./doom-mcp.sock"
#define MCP_BUFFER_SIZE 4096
#define MAX_QUEUED_COMMANDS 32

// Command queue structures
typedef enum {
    MCP_CMD_WARP,
    MCP_CMD_SPAWN
} mcp_command_type_t;

typedef struct {
    mcp_command_type_t type;
    union {
        struct {
            int episode;
            int map;
        } warp;
        struct {
            mobjtype_t entity_type;
            fixed_t x;
            fixed_t y;
            fixed_t z;
        } spawn;
    } params;
} mcp_queued_command_t;

static mcp_queued_command_t command_queue[MAX_QUEUED_COMMANDS];
static int queue_head = 0;
static int queue_tail = 0;
static pthread_mutex_t queue_mutex = PTHREAD_MUTEX_INITIALIZER;

static int mcp_enabled = 0;
static int mcp_socket_fd = -1;
static pthread_t mcp_thread;
static pthread_mutex_t mcp_mutex = PTHREAD_MUTEX_INITIALIZER;
static char mcp_socket_path[256] = MCP_DEFAULT_SOCKET_PATH;

// Parse command line arguments for MCP configuration
static void MCP_ParseArgs(void)
{
    int p;

    p = M_CheckParmWithArgs("-mcpsocket", 1);
    if (p)
    {
        strncpy(mcp_socket_path, myargv[p + 1], sizeof(mcp_socket_path) - 1);
        mcp_socket_path[sizeof(mcp_socket_path) - 1] = '\0';
        printf("MCP: Using custom socket path: %s\n", mcp_socket_path);
    }
}

// Entity type name mapping
typedef struct {
    const char *name;
    mobjtype_t type;
} entity_name_mapping_t;

static entity_name_mapping_t entity_names[] = {
    {"imp", MT_TROOP},
    {"demon", MT_SERGEANT},
    {"pinky", MT_SERGEANT},
    {"cacodemon", MT_HEAD},
    {"caco", MT_HEAD},
    {"baron", MT_BRUISER},
    {"hellknight", MT_KNIGHT},
    {"knight", MT_KNIGHT},
    {"lostsoul", MT_SKULL},
    {"skull", MT_SKULL},
    {"zombieman", MT_POSSESSED},
    {"shotgunguy", MT_SHOTGUY},
    {"sergeant", MT_SHOTGUY},
    {"chaingunner", MT_CHAINGUY},
    {"archvile", MT_VILE},
    {"vile", MT_VILE},
    {"revenant", MT_UNDEAD},
    {"mancubus", MT_FATSO},
    {"fatso", MT_FATSO},
    {"painelemental", MT_PAIN},
    {"pain", MT_PAIN},
    {"arachnotron", MT_BABY},
    {"spiderdemon", MT_SPIDER},
    {"spider", MT_SPIDER},
    {"cyberdemon", MT_CYBORG},
    {"cyber", MT_CYBORG},
    {NULL, 0}
};

static mobjtype_t MCP_ParseEntityType(const char *name)
{
    for (int i = 0; entity_names[i].name != NULL; i++) {
        if (strcasecmp(name, entity_names[i].name) == 0) {
            return entity_names[i].type;
        }
    }
    return -1;  // Invalid type
}

// Queue helper functions
static boolean MCP_QueueCommand(mcp_queued_command_t *cmd)
{
    int next_tail;

    pthread_mutex_lock(&queue_mutex);

    next_tail = (queue_tail + 1) % MAX_QUEUED_COMMANDS;
    if (next_tail == queue_head) {
        pthread_mutex_unlock(&queue_mutex);
        return false;  // Queue full
    }

    command_queue[queue_tail] = *cmd;
    queue_tail = next_tail;

    pthread_mutex_unlock(&queue_mutex);
    return true;
}

static boolean MCP_DequeueCommand(mcp_queued_command_t *cmd)
{
    pthread_mutex_lock(&queue_mutex);

    if (queue_head == queue_tail) {
        pthread_mutex_unlock(&queue_mutex);
        return false;  // Queue empty
    }

    *cmd = command_queue[queue_head];
    queue_head = (queue_head + 1) % MAX_QUEUED_COMMANDS;

    pthread_mutex_unlock(&queue_mutex);
    return true;
}

// Get player status as JSON
static void MCP_GetPlayerStatus(char *buffer)
{
    player_t *plyr;
    cJSON *json, *position, *weapons, *owned, *ammo, *keys, *cheats;
    int i;

    plyr = &players[consoleplayer];

    if (!plyr || !plyr->mo)
    {
        strcpy(buffer, "{\"error\":\"Player not initialized\"}");
        return;
    }

    json = cJSON_CreateObject();
    if (!json)
    {
        strcpy(buffer, "{\"error\":\"Failed to create JSON object\"}");
        return;
    }

    // Basic stats
    cJSON_AddNumberToObject(json, "health", plyr->health);
    cJSON_AddNumberToObject(json, "armor", plyr->armorpoints);
    cJSON_AddNumberToObject(json, "armorType", plyr->armortype);

    // Position
    position = cJSON_CreateObject();
    cJSON_AddNumberToObject(position, "x", plyr->mo->x >> FRACBITS);
    cJSON_AddNumberToObject(position, "y", plyr->mo->y >> FRACBITS);
    cJSON_AddNumberToObject(position, "z", plyr->mo->z >> FRACBITS);
    cJSON_AddNumberToObject(position, "angle", plyr->mo->angle >> 24);
    cJSON_AddItemToObject(json, "position", position);

    // Weapons
    weapons = cJSON_CreateObject();
    cJSON_AddStringToObject(weapons, "current", weapon_names[plyr->readyweapon]);
    
    owned = cJSON_CreateArray();
    for (i = 0; i < NUMWEAPONS; i++)
    {
        if (plyr->weaponowned[i])
        {
            cJSON_AddItemToArray(owned, cJSON_CreateString(weapon_names[i]));
        }
    }
    cJSON_AddItemToObject(weapons, "owned", owned);
    cJSON_AddItemToObject(json, "weapons", weapons);

    // Ammo
    ammo = cJSON_CreateObject();
    cJSON_AddNumberToObject(ammo, "bullets", plyr->ammo[am_clip]);
    cJSON_AddNumberToObject(ammo, "shells", plyr->ammo[am_shell]);
    cJSON_AddNumberToObject(ammo, "cells", plyr->ammo[am_cell]);
    cJSON_AddNumberToObject(ammo, "rockets", plyr->ammo[am_misl]);
    cJSON_AddItemToObject(json, "ammo", ammo);

    // Keys
    keys = cJSON_CreateObject();
    cJSON_AddBoolToObject(keys, "blue", plyr->cards[it_bluecard] || plyr->cards[it_blueskull]);
    cJSON_AddBoolToObject(keys, "yellow", plyr->cards[it_yellowcard] || plyr->cards[it_yellowskull]);
    cJSON_AddBoolToObject(keys, "red", plyr->cards[it_redcard] || plyr->cards[it_redskull]);
    cJSON_AddItemToObject(json, "keys", keys);

    // Cheats
    cheats = cJSON_CreateObject();
    cJSON_AddBoolToObject(cheats, "godMode", plyr->cheats & CF_GODMODE);
    cJSON_AddBoolToObject(cheats, "noClip", plyr->cheats & CF_NOCLIP);
    cJSON_AddItemToObject(json, "cheats", cheats);

    // Convert to string
    char *json_string = cJSON_Print(json);
    if (json_string)
    {
        strncpy(buffer, json_string, MCP_BUFFER_SIZE - 1);
        buffer[MCP_BUFFER_SIZE - 1] = '\0';
        free(json_string);
    }
    else
    {
        strcpy(buffer, "{\"error\":\"Failed to serialize JSON\"}");
    }

    cJSON_Delete(json);
}

// Get level info as JSON
static void MCP_GetLevelInfo(char *buffer)
{
    int enemies_alive;
    thinker_t *th;
    mobj_t *mo;
    cJSON *json;
    char level_name[16];

    json = cJSON_CreateObject();
    if (!json)
    {
        strcpy(buffer, "{\"error\":\"Failed to create JSON object\"}");
        return;
    }

    cJSON_AddNumberToObject(json, "episode", gameepisode);
    cJSON_AddNumberToObject(json, "map", gamemap);
    
    snprintf(level_name, sizeof(level_name), "E%dM%d", gameepisode, gamemap);
    cJSON_AddStringToObject(json, "name", level_name);

    // Count enemies
    enemies_alive = 0;
    for (th = thinkercap.next; th != &thinkercap; th = th->next)
    {
        if (th->function.acp1 == (actionf_p1)P_MobjThinker)
        {
            mo = (mobj_t *)th;
            if (mo->flags & MF_COUNTKILL)
            {
                if (mo->health > 0)
                    enemies_alive++;
            }
        }
    }

    cJSON_AddNumberToObject(json, "enemiesAlive", enemies_alive);
    cJSON_AddNumberToObject(json, "totalEnemies", totalkills);
    cJSON_AddNumberToObject(json, "itemsCollected", players[consoleplayer].itemcount);
    cJSON_AddNumberToObject(json, "totalItems", totalitems);
    cJSON_AddNumberToObject(json, "secretsFound", players[consoleplayer].secretcount);
    cJSON_AddNumberToObject(json, "totalSecrets", totalsecret);

    // Convert to string
    char *json_string = cJSON_Print(json);
    if (json_string)
    {
        strncpy(buffer, json_string, MCP_BUFFER_SIZE - 1);
        buffer[MCP_BUFFER_SIZE - 1] = '\0';
        free(json_string);
    }
    else
    {
        strcpy(buffer, "{\"error\":\"Failed to serialize JSON\"}");
    }

    cJSON_Delete(json);
}

// Get game stats as JSON
static void MCP_GetGameStats(char *buffer)
{
    player_t *plyr = &players[consoleplayer];
    cJSON *json;

    json = cJSON_CreateObject();
    if (!json)
    {
        strcpy(buffer, "{\"error\":\"Failed to create JSON object\"}");
        return;
    }

    cJSON_AddNumberToObject(json, "killCount", plyr->killcount);
    cJSON_AddNumberToObject(json, "itemCount", plyr->itemcount);
    cJSON_AddNumberToObject(json, "secretCount", plyr->secretcount);
    cJSON_AddNumberToObject(json, "gameTime", gametic);
    cJSON_AddNumberToObject(json, "levelTime", leveltime);
    cJSON_AddNumberToObject(json, "deaths", 0); // Track deaths if needed

    // Convert to string
    char *json_string = cJSON_Print(json);
    if (json_string)
    {
        strncpy(buffer, json_string, MCP_BUFFER_SIZE - 1);
        buffer[MCP_BUFFER_SIZE - 1] = '\0';
        free(json_string);
    }
    else
    {
        strcpy(buffer, "{\"error\":\"Failed to serialize JSON\"}");
    }

    cJSON_Delete(json);
}

// Get entity list as JSON
static void MCP_GetEntityList(char *buffer)
{
    thinker_t *th;
    mobj_t *mo;
    cJSON *json, *array, *entity;

    json = cJSON_CreateArray();
    if (!json)
    {
        strcpy(buffer, "{\"error\":\"Failed to create JSON array\"}");
        return;
    }

    for (th = thinkercap.next; th != &thinkercap; th = th->next)
    {
        if (th->function.acp1 == (actionf_p1)P_MobjThinker)
        {
            mo = (mobj_t *)th;

            // Skip the player
            if (mo->player != NULL)
                continue;

            entity = cJSON_CreateObject();
            if (!entity)
                continue;

            cJSON_AddNumberToObject(entity, "id", (int)(uintptr_t)mo); // Use pointer as ID
            cJSON_AddNumberToObject(entity, "type", mo->type);
            cJSON_AddNumberToObject(entity, "x", mo->x >> FRACBITS);
            cJSON_AddNumberToObject(entity, "y", mo->y >> FRACBITS);
            cJSON_AddNumberToObject(entity, "z", mo->z >> FRACBITS);
            cJSON_AddNumberToObject(entity, "angle", mo->angle >> 24);
            cJSON_AddNumberToObject(entity, "health", mo->health);
            cJSON_AddNumberToObject(entity, "flags", mo->flags);

            // Classify entity type
            if (mo->flags & MF_COUNTKILL)
            {
                cJSON_AddStringToObject(entity, "category", "monster");
            }
            else if (mo->flags & MF_COUNTITEM)
            {
                cJSON_AddStringToObject(entity, "category", "item");
            }
            else if (mo->flags & MF_MISSILE)
            {
                cJSON_AddStringToObject(entity, "category", "projectile");
            }
            else
            {
                cJSON_AddStringToObject(entity, "category", "other");
            }

            cJSON_AddItemToArray(json, entity);
        }
    }

    // Convert to string
    char *json_string = cJSON_Print(json);
    if (json_string)
    {
        strncpy(buffer, json_string, MCP_BUFFER_SIZE - 1);
        buffer[MCP_BUFFER_SIZE - 1] = '\0';
        free(json_string);
    }
    else
    {
        strcpy(buffer, "{\"error\":\"Failed to serialize JSON\"}");
    }

    cJSON_Delete(json);
}

// Execute commands from MCP client
static void MCP_ExecuteCommand(const char *cmd, const char *params, char *response)
{
    cJSON *json, *data, *params_json = NULL;
    player_t *plyr = &players[consoleplayer];

    // Parse parameters if provided
    if (params && strlen(params) > 0)
    {
        params_json = cJSON_Parse(params);
        if (!params_json)
        {
            strcpy(response, "{\"success\":false,\"message\":\"Invalid JSON parameters\"}");
            return;
        }
    }

    json = cJSON_CreateObject();
    if (!json)
    {
        strcpy(response, "{\"error\":\"Failed to create JSON object\"}");
        if (params_json) cJSON_Delete(params_json);
        return;
    }

    if (strcmp(cmd, "warp") == 0)
    {
        cJSON *ep_item = cJSON_GetObjectItem(params_json, "episode");
        cJSON *map_item = cJSON_GetObjectItem(params_json, "map");

        if (cJSON_IsNumber(ep_item) && cJSON_IsNumber(map_item))
        {
            mcp_queued_command_t queued_cmd;
            queued_cmd.type = MCP_CMD_WARP;
            queued_cmd.params.warp.episode = ep_item->valueint;
            queued_cmd.params.warp.map = map_item->valueint;

            if (MCP_QueueCommand(&queued_cmd)) {
                cJSON_AddBoolToObject(json, "success", true);
                cJSON_AddStringToObject(json, "message", "Warp command queued");
            } else {
                cJSON_AddBoolToObject(json, "success", false);
                cJSON_AddStringToObject(json, "message", "Command queue full");
            }
        }
        else
        {
            cJSON_AddBoolToObject(json, "success", false);
            cJSON_AddStringToObject(json, "message", "Invalid parameters");
        }
    }
    else if (strcmp(cmd, "god") == 0)
    {
        plyr->cheats ^= CF_GODMODE;
        if (plyr->cheats & CF_GODMODE)
        {
            plyr->health = 100;
            plyr->mo->health = 100;
        }
        cJSON_AddBoolToObject(json, "success", true);
        data = cJSON_CreateObject();
        cJSON_AddBoolToObject(data, "enabled", plyr->cheats & CF_GODMODE);
        cJSON_AddItemToObject(json, "data", data);
    }
    else if (strcmp(cmd, "noclip") == 0)
    {
        plyr->cheats ^= CF_NOCLIP;
        cJSON_AddBoolToObject(json, "success", true);
        data = cJSON_CreateObject();
        cJSON_AddBoolToObject(data, "enabled", plyr->cheats & CF_NOCLIP);
        cJSON_AddItemToObject(json, "data", data);
    }
    else if (strcmp(cmd, "teleport") == 0)
    {
        cJSON *x_item = cJSON_GetObjectItem(params_json, "x");
        cJSON *y_item = cJSON_GetObjectItem(params_json, "y");
        cJSON *z_item = cJSON_GetObjectItem(params_json, "z");
        
        if (cJSON_IsNumber(x_item) && cJSON_IsNumber(y_item))
        {
            int x = x_item->valueint;
            int y = y_item->valueint;
            int z = cJSON_IsNumber(z_item) ? z_item->valueint : 0;
            
            if (plyr->mo)
            {
                plyr->mo->x = x << FRACBITS;
                plyr->mo->y = y << FRACBITS;
                if (z != 0)
                    plyr->mo->z = z << FRACBITS;
                else
                    plyr->mo->z = plyr->mo->floorz;

                // Clear momentum
                plyr->mo->momx = 0;
                plyr->mo->momy = 0;
                plyr->mo->momz = 0;

                cJSON_AddBoolToObject(json, "success", true);
            }
            else
            {
                cJSON_AddBoolToObject(json, "success", false);
                cJSON_AddStringToObject(json, "message", "Player not initialized");
            }
        }
        else
        {
            cJSON_AddBoolToObject(json, "success", false);
            cJSON_AddStringToObject(json, "message", "Invalid parameters");
        }
    }
    else if (strcmp(cmd, "spawn") == 0)
    {
        cJSON *type_item = cJSON_GetObjectItem(params_json, "type");
        cJSON *x_item = cJSON_GetObjectItem(params_json, "x");
        cJSON *y_item = cJSON_GetObjectItem(params_json, "y");
        cJSON *z_item = cJSON_GetObjectItem(params_json, "z");
        cJSON *relative_item = cJSON_GetObjectItem(params_json, "relative");

        if (cJSON_IsString(type_item))
        {
            mobjtype_t entity_type = MCP_ParseEntityType(type_item->valuestring);

            if (entity_type == -1) {
                cJSON_AddBoolToObject(json, "success", false);
                cJSON_AddStringToObject(json, "message", "Unknown entity type");
            } else {
                mcp_queued_command_t queued_cmd;
                queued_cmd.type = MCP_CMD_SPAWN;
                queued_cmd.params.spawn.entity_type = entity_type;

                // Support both absolute and relative positioning
                if (cJSON_IsTrue(relative_item) || (!cJSON_IsNumber(x_item) && !cJSON_IsNumber(y_item)))
                {
                    // Spawn relative to player position (offset to the side and forward)
                    player_t *plyr = &players[consoleplayer];
                    if (plyr && plyr->mo)
                    {
                        queued_cmd.params.spawn.x = plyr->mo->x + (150 << FRACBITS);  // 150 units ahead
                        queued_cmd.params.spawn.y = plyr->mo->y + (150 << FRACBITS);  // offset to side
                        queued_cmd.params.spawn.z = ONFLOORZ;  // Let engine find floor
                    }
                    else
                    {
                        cJSON_AddBoolToObject(json, "success", false);
                        cJSON_AddStringToObject(json, "message", "Player not initialized");
                    }
                }
                else if (cJSON_IsNumber(x_item) && cJSON_IsNumber(y_item))
                {
                    // Absolute positioning
                    queued_cmd.params.spawn.x = x_item->valueint << FRACBITS;
                    queued_cmd.params.spawn.y = y_item->valueint << FRACBITS;
                    queued_cmd.params.spawn.z = cJSON_IsNumber(z_item)
                        ? (z_item->valueint << FRACBITS)
                        : ONFLOORZ;
                }
                else
                {
                    cJSON_AddBoolToObject(json, "success", false);
                    cJSON_AddStringToObject(json, "message", "Need x,y coords or relative=true");
                    if (params_json) cJSON_Delete(params_json);
                    goto spawn_done;
                }

                if (MCP_QueueCommand(&queued_cmd)) {
                    cJSON_AddBoolToObject(json, "success", true);
                    cJSON_AddStringToObject(json, "message", "Spawn command queued");
                } else {
                    cJSON_AddBoolToObject(json, "success", false);
                    cJSON_AddStringToObject(json, "message", "Command queue full");
                }
            }
        }
        else
        {
            cJSON_AddBoolToObject(json, "success", false);
            cJSON_AddStringToObject(json, "message", "Invalid parameters (need type, x, y or relative=true)");
        }
        spawn_done:;
    }
    else if (strcmp(cmd, "quicksave") == 0)
    {
        // Use slot 8 for quicksave (following Doom convention)
        G_SaveGame(8, "MCP Quicksave");
        cJSON_AddBoolToObject(json, "success", true);
        data = cJSON_CreateObject();
        cJSON_AddNumberToObject(data, "slot", 8);
        cJSON_AddItemToObject(json, "data", data);
    }
    else if (strcmp(cmd, "quickload") == 0)
    {
        // Load from slot 8
        char *loadname = P_SaveGameFile(8);
        G_LoadGame(loadname);
        cJSON_AddBoolToObject(json, "success", true);
        data = cJSON_CreateObject();
        cJSON_AddNumberToObject(data, "slot", 8);
        cJSON_AddItemToObject(json, "data", data);
    }
    else if (strcmp(cmd, "give") == 0)
    {
        cJSON *type_item = cJSON_GetObjectItem(params_json, "type");
        
        if (cJSON_IsString(type_item))
        {
            const char *type = type_item->valuestring;
            
            if (strcmp(type, "weapons") == 0)
            {
                for (int i = 0; i < NUMWEAPONS; i++)
                    plyr->weaponowned[i] = 1;
                for (int i = 0; i < NUMAMMO; i++)
                    plyr->ammo[i] = plyr->maxammo[i];
            }
            else if (strcmp(type, "ammo") == 0)
            {
                for (int i = 0; i < NUMAMMO; i++)
                    plyr->ammo[i] = plyr->maxammo[i];
            }
            else if (strcmp(type, "keys") == 0)
            {
                for (int i = 0; i < NUMCARDS; i++)
                    plyr->cards[i] = 1;
            }
            else if (strcmp(type, "health") == 0)
            {
                plyr->health = 100;
                plyr->mo->health = 100;
            }
            else if (strcmp(type, "armor") == 0)
            {
                plyr->armorpoints = 200;
                plyr->armortype = 2;
            }
            cJSON_AddBoolToObject(json, "success", true);
        }
        else
        {
            cJSON_AddBoolToObject(json, "success", false);
            cJSON_AddStringToObject(json, "message", "Invalid parameters");
        }
    }
    else
    {
        cJSON_AddBoolToObject(json, "success", false);
        cJSON_AddStringToObject(json, "message", "Unknown command");
    }

    // Convert to string
    char *json_string = cJSON_Print(json);
    if (json_string)
    {
        strncpy(response, json_string, MCP_BUFFER_SIZE - 1);
        response[MCP_BUFFER_SIZE - 1] = '\0';
        free(json_string);
    }
    else
    {
        strcpy(response, "{\"error\":\"Failed to serialize JSON\"}");
    }

    cJSON_Delete(json);
    if (params_json) cJSON_Delete(params_json);
}

// Handle incoming connections
static void *MCP_ServerThread(void *arg)
{
    struct sockaddr_un client_addr;
    socklen_t client_len;
    char buffer[MCP_BUFFER_SIZE];
    char response[MCP_BUFFER_SIZE];
    int client_fd;
    ssize_t bytes_read;
    char cmd[64], params[512];

    while (mcp_enabled)
    {
        client_len = sizeof(client_addr);
        client_fd = accept(mcp_socket_fd, (struct sockaddr *)&client_addr, &client_len);

        if (client_fd < 0)
        {
            if (errno != EAGAIN && errno != EWOULDBLOCK)
                perror("MCP: accept failed");
            continue;
        }

        // Read command
        bytes_read = read(client_fd, buffer, sizeof(buffer) - 1);
        if (bytes_read > 0)
        {
            buffer[bytes_read] = '\0';

            // Parse JSON command
            cJSON *json = cJSON_Parse(buffer);
            if (json)
            {
                cJSON *cmd_item = cJSON_GetObjectItem(json, "command");
                cJSON *params_item = cJSON_GetObjectItem(json, "params");
                
                if (cJSON_IsString(cmd_item))
                {
                    const char *cmd = cmd_item->valuestring;
                    char *params_str = NULL;
                    
                    if (cJSON_IsObject(params_item))
                    {
                        char *params_json = cJSON_Print(params_item);
                        if (params_json)
                        {
                            strncpy(params, params_json, sizeof(params) - 1);
                            params[sizeof(params) - 1] = '\0';
                            free(params_json);
                            params_str = params;
                        }
                    }
                    
                    pthread_mutex_lock(&mcp_mutex);

                    // Handle query commands
                    if (strcmp(cmd, "player_status") == 0)
                    {
                        MCP_GetPlayerStatus(response);
                    }
                    else if (strcmp(cmd, "level_info") == 0)
                    {
                        MCP_GetLevelInfo(response);
                    }
                    else if (strcmp(cmd, "game_stats") == 0)
                    {
                        MCP_GetGameStats(response);
                    }
                    else if (strcmp(cmd, "entity_list") == 0)
                    {
                        MCP_GetEntityList(response);
                    }
                    else
                    {
                        // Handle action commands
                        MCP_ExecuteCommand(cmd, params_str, response);
                    }

                    pthread_mutex_unlock(&mcp_mutex);

                    // Send response
                    strcat(response, "\n");
                    write(client_fd, response, strlen(response));
                }
                else
                {
                    strcpy(response, "{\"error\":\"Invalid command format\"}\n");
                    write(client_fd, response, strlen(response));
                }
                
                cJSON_Delete(json);
            }
            else
            {
                strcpy(response, "{\"error\":\"Invalid JSON\"}\n");
                write(client_fd, response, strlen(response));
            }
        }

        close(client_fd);
    }

    return NULL;
}

// Initialize MCP server
void MCP_Init(void)
{
    struct sockaddr_un addr;

    if (!M_CheckParm("-mcp"))
        return;

    // Parse command line arguments for MCP configuration
    MCP_ParseArgs();

    printf("MCP: Initializing Model Context Protocol server\n");

    // Create Unix domain socket
    mcp_socket_fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (mcp_socket_fd < 0)
    {
        perror("MCP: Failed to create socket");
        return;
    }

    // Remove existing socket file
    unlink(mcp_socket_path);

    // Bind socket
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, mcp_socket_path, sizeof(addr.sun_path) - 1);

    if (bind(mcp_socket_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0)
    {
        perror("MCP: Failed to bind socket");
        close(mcp_socket_fd);
        mcp_socket_fd = -1;
        return;
    }

    // Listen for connections
    if (listen(mcp_socket_fd, 5) < 0)
    {
        perror("MCP: Failed to listen on socket");
        close(mcp_socket_fd);
        mcp_socket_fd = -1;
        return;
    }

    mcp_enabled = 1;

    // Start server thread
    if (pthread_create(&mcp_thread, NULL, MCP_ServerThread, NULL) != 0)
    {
        perror("MCP: Failed to create server thread");
        mcp_enabled = 0;
        close(mcp_socket_fd);
        mcp_socket_fd = -1;
        return;
    }

    printf("MCP: Server listening on %s\n", mcp_socket_path);
}

// Shutdown MCP server
void MCP_Shutdown(void)
{
    if (!mcp_enabled)
        return;

    printf("MCP: Shutting down server\n");

    mcp_enabled = 0;

    // Close socket to unblock accept()
    if (mcp_socket_fd >= 0)
    {
        close(mcp_socket_fd);
        mcp_socket_fd = -1;
    }

    // Wait for thread to finish
    pthread_join(mcp_thread, NULL);

    // Remove socket file
    unlink(mcp_socket_path);
}

// Update function called from game loop
void MCP_Update(void)
{
    mcp_queued_command_t cmd;

    // Process all queued commands this frame
    while (MCP_DequeueCommand(&cmd))
    {
        switch (cmd.type)
        {
            case MCP_CMD_WARP:
                // Use current skill level instead of hardcoded sk_medium
                G_DeferedInitNew(gameskill,
                               cmd.params.warp.episode,
                               cmd.params.warp.map);
                break;

            case MCP_CMD_SPAWN:
                // Spawn the entity in the main game thread
                P_SpawnMobj(
                    cmd.params.spawn.x,
                    cmd.params.spawn.y,
                    cmd.params.spawn.z,
                    cmd.params.spawn.entity_type
                );
                break;
        }
    }
}
