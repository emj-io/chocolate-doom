import * as net from 'net';

export interface CommandResult {
  success: boolean;
  message?: string;
  data?: any;
}

export class DoomCommands {
  private socketPath: string;
  private maxRetries: number = 3;
  private retryDelay: number = 100; // milliseconds
  private timeout: number = 5000; // milliseconds

  constructor(socketPath: string, options?: { maxRetries?: number; retryDelay?: number; timeout?: number }) {
    this.socketPath = socketPath;
    if (options) {
      this.maxRetries = options.maxRetries ?? this.maxRetries;
      this.retryDelay = options.retryDelay ?? this.retryDelay;
      this.timeout = options.timeout ?? this.timeout;
    }
  }

  private async sendCommand(command: string, params?: any, retryCount: number = 0): Promise<CommandResult> {
    return new Promise((resolve) => {
      // Validate input
      if (!command || typeof command !== 'string') {
        return resolve({
          success: false,
          message: 'Invalid command: must be a non-empty string'
        });
      }

      // Validate params if provided
      if (params !== undefined && params !== null && typeof params !== 'object') {
        return resolve({
          success: false,
          message: 'Invalid parameters: must be an object or null'
        });
      }

      const client = net.createConnection(this.socketPath);
      let responseReceived = false;
      let timeoutId: NodeJS.Timeout;

      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        if (!client.destroyed) {
          client.removeAllListeners();
          client.end();
        }
      };

      // Set timeout
      timeoutId = setTimeout(() => {
        if (!responseReceived) {
          responseReceived = true;
          cleanup();
          if (retryCount < this.maxRetries) {
            setTimeout(() => {
              this.sendCommand(command, params, retryCount + 1).then(resolve);
            }, this.retryDelay);
          } else {
            resolve({
              success: false,
              message: `Command timeout after ${this.maxRetries + 1} attempts`
            });
          }
        }
      }, this.timeout);

      client.on('connect', () => {
        try {
          const message = JSON.stringify({ command, params }) + '\n';
          client.write(message, 'utf8');
        } catch (error) {
          if (!responseReceived) {
            responseReceived = true;
            cleanup();
            resolve({
              success: false,
              message: `Failed to send command: ${error instanceof Error ? error.message : String(error)}`
            });
          }
        }
      });

      let buffer = '';
      client.on('data', (data) => {
        if (responseReceived) return;

        try {
          buffer += data.toString('utf8');
          const lines = buffer.split('\n');

          for (let i = 0; i < lines.length - 1; i++) {
            const line = lines[i].trim();
            if (line) {
              responseReceived = true;
              cleanup();

              try {
                const result = JSON.parse(line);
                return resolve(result as CommandResult);
              } catch (parseError) {
                console.warn(`Failed to parse JSON response: ${line}`);
                return resolve({ success: true, message: 'Command executed', data: line });
              }
            }
          }

          // Keep the last incomplete line in buffer
          buffer = lines[lines.length - 1];
        } catch (error) {
          if (!responseReceived) {
            responseReceived = true;
            cleanup();
            resolve({
              success: false,
              message: `Data processing error: ${error instanceof Error ? error.message : String(error)}`
            });
          }
        }
      });

      client.on('error', (err: any) => {
        if (responseReceived) return;
        responseReceived = true;
        cleanup();

        // Handle specific socket errors
        if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
          if (retryCount < this.maxRetries) {
            setTimeout(() => {
              this.sendCommand(command, params, retryCount + 1).then(resolve);
            }, this.retryDelay);
          } else {
            resolve({
              success: false,
              message: `Doom is not running or MCP server is not enabled. Start Doom with -mcp flag. (${this.maxRetries + 1} attempts failed)`
            });
          }
        } else {
          resolve({
            success: false,
            message: `Connection error: ${err.code || err.message || String(err)}`
          });
        }
      });

      client.on('close', () => {
        if (!responseReceived) {
          responseReceived = true;
          cleanup();
          if (retryCount < this.maxRetries) {
            setTimeout(() => {
              this.sendCommand(command, params, retryCount + 1).then(resolve);
            }, this.retryDelay);
          } else {
            resolve({
              success: false,
              message: `Connection closed unexpectedly after ${this.maxRetries + 1} attempts`
            });
          }
        }
      });
    });
  }

  async warp(episode: number, map: number): Promise<CommandResult> {
    // Enhanced input validation
    if (!Number.isInteger(episode) || episode < 1 || episode > 4) {
      return {
        success: false,
        message: 'Episode must be an integer between 1 and 4',
      };
    }
    if (!Number.isInteger(map) || map < 1 || map > 9) {
      return {
        success: false,
        message: 'Map must be an integer between 1 and 9',
      };
    }

    try {
      const result = await this.sendCommand('warp', { episode, map });
      if (result.success) {
        result.message = `Warped to E${episode}M${map}`;
      }
      return result;
    } catch (error) {
      return {
        success: false,
        message: `Warp command failed: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  async give(type: string, amount?: number, all?: boolean): Promise<CommandResult> {
    const validTypes = ['health', 'armor', 'weapons', 'ammo', 'keys'];
    if (!validTypes.includes(type)) {
      return {
        success: false,
        message: `Invalid type. Must be one of: ${validTypes.join(', ')}`,
      };
    }

    const params: any = { type };
    if (all !== undefined) params.all = all;
    if (amount !== undefined) params.amount = amount;

    const result = await this.sendCommand('give', params);
    if (result.success) {
      if (all) {
        result.message = `Gave all ${type}`;
      } else if (amount) {
        result.message = `Gave ${amount} ${type}`;
      } else {
        result.message = `Gave ${type}`;
      }
    }
    return result;
  }

  async toggleGodMode(enabled?: boolean): Promise<CommandResult> {
    const result = await this.sendCommand('god', { enabled });
    if (result.success) {
      if (result.data?.enabled !== undefined) {
        result.message = `God mode ${result.data.enabled ? 'enabled' : 'disabled'}`;
      } else {
        result.message = 'God mode toggled';
      }
    }
    return result;
  }

  async toggleNoclip(enabled?: boolean): Promise<CommandResult> {
    const result = await this.sendCommand('noclip', { enabled });
    if (result.success) {
      if (result.data?.enabled !== undefined) {
        result.message = `Noclip ${result.data.enabled ? 'enabled' : 'disabled'}`;
      } else {
        result.message = 'Noclip toggled';
      }
    }
    return result;
  }

  async teleport(x: number, y: number, z?: number): Promise<CommandResult> {
    const params: any = { x, y };
    if (z !== undefined) params.z = z;

    const result = await this.sendCommand('teleport', params);
    if (result.success) {
      result.message = `Teleported to (${x}, ${y}${z !== undefined ? `, ${z}` : ''})`;
    }
    return result;
  }

  async spawn(type: string, x: number, y: number, z?: number): Promise<CommandResult> {
    const params: any = { type, x, y };
    if (z !== undefined) params.z = z;

    const result = await this.sendCommand('spawn', params);
    if (result.success) {
      result.message = `Spawned ${type} at (${x}, ${y}${z !== undefined ? `, ${z}` : ''})`;
    }
    return result;
  }

  async quickSave(): Promise<CommandResult> {
    const result = await this.sendCommand('quicksave');
    if (result.success) {
      result.message = 'Game saved';
    }
    return result;
  }

  async quickLoad(): Promise<CommandResult> {
    const result = await this.sendCommand('quickload');
    if (result.success) {
      result.message = 'Game loaded';
    }
    return result;
  }

  async kill(target?: string): Promise<CommandResult> {
    const result = await this.sendCommand('kill', { target });
    if (result.success) {
      result.message = target ? `Killed ${target}` : 'Killed all enemies';
    }
    return result;
  }

  async freeze(enabled?: boolean): Promise<CommandResult> {
    const result = await this.sendCommand('freeze', { enabled });
    if (result.success) {
      if (result.data?.enabled !== undefined) {
        result.message = `Game ${result.data.enabled ? 'frozen' : 'unfrozen'}`;
      } else {
        result.message = 'Game freeze toggled';
      }
    }
    return result;
  }
}