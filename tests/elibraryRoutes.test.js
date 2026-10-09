import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/redis.js', () => ({
  default: {
    get: vi.fn(),
    set: vi.fn(),
    setEx: vi.fn(),
    del: vi.fn(),
    keys: vi.fn(),
  },
}));

import publicBookRouter from '../routes/books.js';

const hasRoute = (router, method, path) =>
  router.stack.some((layer) => !!layer.route && layer.route.path === path && layer.route.methods[method.toLowerCase()]);

describe('e-library books router', () => {
  it('registers a collection-level bookmarks endpoint for My Library', () => {
    expect(hasRoute(publicBookRouter, 'get', '/bookmarks/all')).toBe(true);
  });
});
