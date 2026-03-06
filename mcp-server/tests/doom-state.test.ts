import { DoomGameState, PlayerStatus, LevelInfo, GameStats, Entity } from '../src/doom-state';
import * as net from 'net';
import * as fs from 'fs';

jest.mock('net');
jest.mock('fs');

describe('DoomGameState', () => {
  let doomState: DoomGameState;
  const mockSocketPath = '/tmp/test-doom.sock';

  beforeEach(() => {
    doomState = new DoomGameState(mockSocketPath);
    jest.clearAllMocks();
  });

  describe('getPlayerStatus', () => {
    it('should return player status when connected', async () => {
      const mockStatus: PlayerStatus = {
        health: 100,
        armor: 50,
        armorType: 1,
        position: { x: 1000, y: -2000, z: 0, angle: 45 },
        weapons: { current: 'shotgun', owned: ['pistol', 'shotgun'] },
        ammo: { bullets: 100, shells: 20, cells: 0, rockets: 0 },
        keys: { blue: true, yellow: false, red: false },
        cheats: { godMode: false, noClip: false },
      };

      let connectHandler: (() => void) | null = null;
      let dataHandler: ((data: Buffer) => void) | null = null;

      const mockClient = {
        write: jest.fn(() => {
          // When write is called, simulate receiving the response
          if (dataHandler) {
            dataHandler(Buffer.from(JSON.stringify(mockStatus) + '\n'));
          }
        }),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'data') {
            dataHandler = callback;
          } else if (event === 'connect') {
            connectHandler = callback;
            // Immediately call the connect handler when it's registered
            setTimeout(() => callback(), 0);
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        return mockClient;
      });

      const status = await doomState.getPlayerStatus();
      expect(status).toEqual(mockStatus);
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'player_status' }) + '\n'
      );
    });

    it('should return mock data when Doom is not connected', async () => {
      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'error') {
            callback({ code: 'ECONNREFUSED' });
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        return mockClient;
      });

      const status = await doomState.getPlayerStatus();
      expect(status).toBeDefined();
      expect(status.health).toBe(100);
      expect(status.weapons.current).toBe('pistol');
    });
  });

  describe('getLevelInfo', () => {
    it('should return level information', async () => {
      const mockLevelInfo: LevelInfo = {
        episode: 2,
        map: 3,
        name: 'E2M3: Refinery',
        enemiesAlive: 25,
        totalEnemies: 30,
        itemsCollected: 15,
        totalItems: 50,
        secretsFound: 2,
        totalSecrets: 5,
      };

      let connectHandler: (() => void) | null = null;
      let dataHandler: ((data: Buffer) => void) | null = null;

      const mockClient = {
        write: jest.fn(() => {
          // When write is called, simulate receiving the response
          if (dataHandler) {
            dataHandler(Buffer.from(JSON.stringify(mockLevelInfo) + '\n'));
          }
        }),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'data') {
            dataHandler = callback;
          } else if (event === 'connect') {
            connectHandler = callback;
            // Immediately call the connect handler when it's registered
            setTimeout(() => callback(), 0);
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        return mockClient;
      });

      const info = await doomState.getLevelInfo();
      expect(info).toEqual(mockLevelInfo);
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'level_info' }) + '\n'
      );
    });
  });

  describe('getGameStats', () => {
    it('should return game statistics', async () => {
      const mockStats: GameStats = {
        killCount: 42,
        itemCount: 18,
        secretCount: 3,
        gameTime: 3600,
        levelTime: 300,
        deaths: 2,
      };

      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'data') {
            callback(Buffer.from(JSON.stringify(mockStats) + '\n'));
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        // Simulate immediate connection by calling the 'connect' event handler
        return mockClient;
      });

      const stats = await doomState.getGameStats();
      expect(stats).toEqual(mockStats);
    });
  });

  describe('getEntityList', () => {
    it('should return list of entities', async () => {
      const mockEntities: Entity[] = [
        { id: 1, type: 'player', position: { x: 1000, y: -2000, z: 0 }, health: 100, active: true },
        { id: 2, type: 'imp', position: { x: 1500, y: -1800, z: 0 }, health: 60, active: true },
        { id: 3, type: 'zombieman', position: { x: 800, y: -2200, z: 0 }, health: 0, active: false },
      ];

      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'data') {
            callback(Buffer.from(JSON.stringify(mockEntities) + '\n'));
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        // Simulate immediate connection by calling the 'connect' event handler
        return mockClient;
      });

      const entities = await doomState.getEntityList();
      expect(entities).toEqual(mockEntities);
      expect(entities).toHaveLength(3);
    });
  });

  describe('waitForConnection', () => {
    it('should return true when connection is established', async () => {
      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'data') {
            callback(Buffer.from(JSON.stringify({ gameTime: 100 }) + '\n'));
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        // Simulate immediate connection by calling the 'connect' event handler
        return mockClient;
      });

      const connected = await doomState.waitForConnection(100);
      expect(connected).toBe(true);
      expect(doomState.isConnected()).toBe(true);
    });

    it('should return false after timeout', async () => {
      // Mock createConnection to always throw/reject
      (net.createConnection as jest.Mock).mockImplementation(() => {
        throw new Error('Connection failed');
      });

      const connected = await doomState.waitForConnection(100);
      expect(connected).toBe(false);
      expect(doomState.isConnected()).toBe(false);
    });
  });

  describe('timeout handling', () => {
    it('should handle connection timeout gracefully', async () => {
      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn(),
        setTimeout: jest.fn((timeout, callback) => {
          callback();
        }),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        // Simulate immediate connection by calling the 'connect' event handler
        return mockClient;
      });

      const status = await doomState.getPlayerStatus();
      expect(status).toBeDefined();
      expect(mockClient.destroy).toHaveBeenCalled();
    });
  });
});