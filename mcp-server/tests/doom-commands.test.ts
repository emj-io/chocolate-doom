import { DoomCommands, CommandResult } from '../src/doom-commands';
import * as net from 'net';

jest.mock('net');

describe('DoomCommands', () => {
  let doomCommands: DoomCommands;
  const mockSocketPath = '/tmp/test-doom.sock';

  beforeEach(() => {
    doomCommands = new DoomCommands(mockSocketPath);
    jest.clearAllMocks();
  });

  const setupMockConnection = (response: any) => {
    let connectHandler: (() => void) | null = null;
    let dataHandler: ((data: Buffer) => void) | null = null;

    const mockClient = {
      write: jest.fn(() => {
        // When write is called, simulate receiving the response
        if (dataHandler) {
          dataHandler(Buffer.from(JSON.stringify(response) + '\n'));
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

    return mockClient;
  };

  const setupMockError = (errorCode: string = 'ECONNREFUSED') => {
    const mockClient = {
      write: jest.fn(),
      end: jest.fn(),
      on: jest.fn((event, callback) => {
        if (event === 'error') {
          callback({ code: errorCode, message: 'Connection refused' });
        }
      }),
      setTimeout: jest.fn(),
      destroy: jest.fn(),
    };

    (net.createConnection as jest.Mock).mockImplementation(() => mockClient);
    return mockClient;
  };

  describe('warp', () => {
    it('should warp to a valid level', async () => {
      const mockClient = setupMockConnection({ success: true });

      const result = await doomCommands.warp(1, 1);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Warped to E1M1');
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'warp', params: { episode: 1, map: 1 } }) + '\n'
      );
    });

    it('should reject invalid episode number', async () => {
      const result = await doomCommands.warp(5, 1);
      expect(result.success).toBe(false);
      expect(result.message).toBe('Episode must be between 1 and 4');
    });

    it('should reject invalid map number', async () => {
      const result = await doomCommands.warp(1, 10);
      expect(result.success).toBe(false);
      expect(result.message).toBe('Map must be between 1 and 9');
    });

    it('should handle connection errors', async () => {
      setupMockError();
      const result = await doomCommands.warp(1, 1);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Doom is not running');
    });
  });

  describe('give', () => {
    it('should give all weapons', async () => {
      const mockClient = setupMockConnection({ success: true });

      const result = await doomCommands.give('weapons', undefined, true);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Gave all weapons');
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'give', params: { type: 'weapons', all: true } }) + '\n'
      );
    });

    it('should give specific amount of health', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.give('health', 50);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Gave 50 health');
    });

    it('should reject invalid item type', async () => {
      const result = await doomCommands.give('invalid', 100);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid type');
    });

    it('should give keys', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.give('keys');
      expect(result.success).toBe(true);
      expect(result.message).toBe('Gave keys');
    });
  });

  describe('toggleGodMode', () => {
    it('should enable god mode', async () => {
      setupMockConnection({ success: true, data: { enabled: true } });

      const result = await doomCommands.toggleGodMode(true);
      expect(result.success).toBe(true);
      expect(result.message).toBe('God mode enabled');
    });

    it('should disable god mode', async () => {
      setupMockConnection({ success: true, data: { enabled: false } });

      const result = await doomCommands.toggleGodMode(false);
      expect(result.success).toBe(true);
      expect(result.message).toBe('God mode disabled');
    });

    it('should toggle god mode without parameter', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.toggleGodMode();
      expect(result.success).toBe(true);
      expect(result.message).toBe('God mode toggled');
    });
  });

  describe('toggleNoclip', () => {
    it('should enable noclip', async () => {
      setupMockConnection({ success: true, data: { enabled: true } });

      const result = await doomCommands.toggleNoclip(true);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Noclip enabled');
    });

    it('should disable noclip', async () => {
      setupMockConnection({ success: true, data: { enabled: false } });

      const result = await doomCommands.toggleNoclip(false);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Noclip disabled');
    });
  });

  describe('teleport', () => {
    it('should teleport to 2D coordinates', async () => {
      const mockClient = setupMockConnection({ success: true });

      const result = await doomCommands.teleport(1000, -2000);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Teleported to (1000, -2000)');
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'teleport', params: { x: 1000, y: -2000 } }) + '\n'
      );
    });

    it('should teleport to 3D coordinates', async () => {
      const mockClient = setupMockConnection({ success: true });

      const result = await doomCommands.teleport(1000, -2000, 100);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Teleported to (1000, -2000, 100)');
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'teleport', params: { x: 1000, y: -2000, z: 100 } }) + '\n'
      );
    });
  });

  describe('spawn', () => {
    it('should spawn entity at 2D coordinates', async () => {
      const mockClient = setupMockConnection({ success: true });

      const result = await doomCommands.spawn('imp', 500, -1500);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Spawned imp at (500, -1500)');
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'spawn', params: { type: 'imp', x: 500, y: -1500 } }) + '\n'
      );
    });

    it('should spawn entity at 3D coordinates', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.spawn('cacodemon', 500, -1500, 200);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Spawned cacodemon at (500, -1500, 200)');
    });
  });

  describe('quickSave and quickLoad', () => {
    it('should quick save game', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.quickSave();
      expect(result.success).toBe(true);
      expect(result.message).toBe('Game saved');
    });

    it('should quick load game', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.quickLoad();
      expect(result.success).toBe(true);
      expect(result.message).toBe('Game loaded');
    });
  });

  describe('kill', () => {
    it('should kill all enemies', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.kill();
      expect(result.success).toBe(true);
      expect(result.message).toBe('Killed all enemies');
    });

    it('should kill specific target', async () => {
      const mockClient = setupMockConnection({ success: true });

      const result = await doomCommands.kill('player');
      expect(result.success).toBe(true);
      expect(result.message).toBe('Killed player');
      expect(mockClient.write).toHaveBeenCalledWith(
        JSON.stringify({ command: 'kill', params: { target: 'player' } }) + '\n'
      );
    });
  });

  describe('freeze', () => {
    it('should freeze game', async () => {
      setupMockConnection({ success: true, data: { enabled: true } });

      const result = await doomCommands.freeze(true);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Game frozen');
    });

    it('should unfreeze game', async () => {
      setupMockConnection({ success: true, data: { enabled: false } });

      const result = await doomCommands.freeze(false);
      expect(result.success).toBe(true);
      expect(result.message).toBe('Game unfrozen');
    });

    it('should toggle freeze without parameter', async () => {
      setupMockConnection({ success: true });

      const result = await doomCommands.freeze();
      expect(result.success).toBe(true);
      expect(result.message).toBe('Game freeze toggled');
    });
  });

  describe('timeout handling', () => {
    it('should handle command timeout', async () => {
      let connectHandler: (() => void) | null = null;

      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'connect') {
            connectHandler = callback;
            // Immediately call the connect handler when it's registered
            setTimeout(() => callback(), 0);
          }
        }),
        setTimeout: jest.fn((timeout, callback) => {
          callback();
        }),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation((path) => {
        return mockClient;
      });

      const result = await doomCommands.warp(1, 1);
      expect(result.success).toBe(false);
      expect(result.message).toBe('Command timeout');
      expect(mockClient.destroy).toHaveBeenCalled();
    });
  });

  describe('connection error handling', () => {
    it('should handle unknown connection errors', async () => {
      const mockClient = {
        write: jest.fn(),
        end: jest.fn(),
        on: jest.fn((event, callback) => {
          if (event === 'error') {
            callback({ code: 'UNKNOWN', message: 'Unknown error occurred' });
          }
        }),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      (net.createConnection as jest.Mock).mockImplementation(() => mockClient);

      const result = await doomCommands.warp(1, 1);
      expect(result.success).toBe(false);
      expect(result.message).toContain('Connection error');
    });
  });
});