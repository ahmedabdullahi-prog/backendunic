import { describe, expect, it } from 'vitest';
import publicBookRouter from '../routes/books.js';

const hasRoute = (router, method, path) =>
  router.stack.some((layer) => !!layer.route && layer.route.path === path && layer.route.methods[method.toLowerCase()]);

describe('e-library books router', () => {
  it('registers a collection-level bookmarks endpoint for My Library', () => {
    expect(hasRoute(publicBookRouter, 'get', '/bookmarks/all')).toBe(true);
  });
});
