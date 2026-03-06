import * as net from 'net';
import * as fs from 'fs';

export interface PlayerStatus {
  health: number;
  armor: number;
  armorType: number;
  position: {
    x: number;
    y: number;
    z: number;
    angle: number;
  };
  weapons: {
    current: string;
    owned: string[];
  };
  ammo: {
    bullets: number;
    shells: number;
    cells: number;
    rockets: number;
  };
  keys: {
    blue: boolean;
    yellow: boolean;
    red: boolean;
  };
  cheats: {
    godMode: boolean;
    noClip: boolean;
  };
}

export interface LevelInfo {
  episode: number;
  map: number;
  name: string;
  enemiesAlive: number;
  totalEnemies: number;
  itemsCollected: number;
  totalItems: number;
  secretsFound: number;
  totalSecrets: number;
}

export interface GameStats {
  killCount: number;
  itemCount: number;
  secretCount: number;
  gameTime: number;
  levelTime: number;
  deaths: number;
}

export interface Entity {
  id: number;
  type: string;
  position: {
    x: number;
    y: number;
    z: number;
  };
  health: number;
  active: boolean;
}

export class DoomGameState {
  private socketPath: string;
  private sharedMemoryPath: string = '/tmp/doom-state.shm';
  private connected: boolean = false;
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

  private async readSharedMemory(): Promise<any> {
    // In a real implementation, we'd use shared memory or a socket connection
    // For now, we'll simulate with a JSON file that Doom would write to
    try {
      if (fs.existsSync(this.sharedMemoryPath)) {
        const data = fs.readFileSync(this.sharedMemoryPath, 'utf-8');
        return JSON.parse(data);
      }
    } catch (error) {
      console.error('Failed to read shared memory:', error);
    }
    return null;
  }

  private async sendCommand(command: string, retryCount: number = 0): Promise<any> {
    return new Promise((resolve, reject) => {
      // Validate input
      if (!command || typeof command !== 'string') {
        return reject(new Error('Invalid command: must be a non-empty string'));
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
        responseReceived = true;
        cleanup();
        if (retryCount < this.maxRetries) {
          setTimeout(() => {
            this.sendCommand(command, retryCount + 1)
              .then(resolve)
              .catch(reject);
          }, this.retryDelay);
        } else {
          resolve(this.getMockData(command));
        }
      }, this.timeout);

      client.on('connect', () => {
        try {
          const message = JSON.stringify({ command }) + '\n';
          client.write(message, 'utf8');
        } catch (error) {
          if (!responseReceived) {
            responseReceived = true;
            cleanup();
            reject(new Error(`Failed to send command: ${error instanceof Error ? error.message : String(error)}`));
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
                const parsed = JSON.parse(line);
                return resolve(parsed);
              } catch (parseError) {
                console.warn(`Failed to parse JSON response: ${line}`);
                return resolve({ success: true, data: line });
              }
            }
          }

          // Keep the last incomplete line in buffer
          buffer = lines[lines.length - 1];
        } catch (error) {
          if (!responseReceived) {
            responseReceived = true;
            cleanup();
            reject(new Error(`Data processing error: ${error instanceof Error ? error.message : String(error)}`));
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
              this.sendCommand(command, retryCount + 1)
                .then(resolve)
                .catch(reject);
            }, this.retryDelay);
          } else {
            resolve(this.getMockData(command));
          }
        } else {
          reject(new Error(`Socket error: ${err.code || err.message || String(err)}`));
        }
      });

      client.on('close', () => {
        if (!responseReceived) {
          responseReceived = true;
          cleanup();
          if (retryCount < this.maxRetries) {
            setTimeout(() => {
              this.sendCommand(command, retryCount + 1)
                .then(resolve)
                .catch(reject);
            }, this.retryDelay);
          } else {
            resolve(this.getMockData(command));
          }
        }
      });
    });
  }

  private getMockData(command: string): any {
    // Return mock data for testing when Doom isn't connected
    switch (command) {
      case 'player_status':
        return {
          health: 100,
          armor: 0,
          armorType: 0,
          position: { x: 1056, y: -3616, z: 0, angle: 90 },
          weapons: { current: 'pistol', owned: ['fist', 'pistol'] },
          ammo: { bullets: 50, shells: 0, cells: 0, rockets: 0 },
          keys: { blue: false, yellow: false, red: false },
          cheats: { godMode: false, noClip: false },
        };
      case 'level_info':
        return {
          episode: 1,
          map: 1,
          name: 'E1M1: Hangar',
          enemiesAlive: 12,
          totalEnemies: 15,
          itemsCollected: 3,
          totalItems: 37,
          secretsFound: 0,
          totalSecrets: 3,
        };
      case 'game_stats':
        return {
          killCount: 3,
          itemCount: 3,
          secretCount: 0,
          gameTime: 127,
          levelTime: 45,
          deaths: 0,
        };
      case 'entity_list':
        return [
          { id: 1, type: 'player', position: { x: 1056, y: -3616, z: 0 }, health: 100, active: true },
          { id: 2, type: 'zombieman', position: { x: 1200, y: -3400, z: 0 }, health: 20, active: true },
          { id: 3, type: 'imp', position: { x: 800, y: -3200, z: 0 }, health: 60, active: true },
        ];
      default:
        return { error: 'Unknown command' };
    }
  }

  async getPlayerStatus(): Promise<PlayerStatus> {
    const data = await this.sendCommand('player_status');
    return data as PlayerStatus;
  }

  async getLevelInfo(): Promise<LevelInfo> {
    const data = await this.sendCommand('level_info');
    return data as LevelInfo;
  }

  async getGameStats(): Promise<GameStats> {
    const data = await this.sendCommand('game_stats');
    return data as GameStats;
  }

  async getEntityList(): Promise<Entity[]> {
    const data = await this.sendCommand('entity_list');
    return data as Entity[];
  }

  async waitForConnection(timeout: number = 5000): Promise<boolean> {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      try {
        const stats = await this.getGameStats();
        if (stats) {
          this.connected = true;
          return true;
        }
      } catch (error) {
        // Keep trying
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return false;
  }

  isConnected(): boolean {
    return this.connected;
  }
}