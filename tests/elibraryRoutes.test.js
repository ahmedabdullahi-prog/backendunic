import { describe, expect, it } from 'vitest';
import publicBookRouter from '../routes/books.js';
import reservationRouter from '../routes/reservationRoutes.js';
import cloudinary from '../config/cloudinary.js';
import { protect } from '../middleware/AuthMiddleware.js';
import { requireUniversityVerification } from '../middleware/requireUniversityVerification.js';
import { readEbook } from '../controller/BookController.js';

const hasRoute = (router, method, path) =>
  router.stack.some((layer) => !!layer.route && layer.route.path === path && layer.route.methods[method.toLowerCase()]);

describe('e-library books router', () => {
  it('registers a collection-level bookmarks endpoint for My Library', () => {
    expect(hasRoute(publicBookRouter, 'get', '/bookmarks/all')).toBe(true);
  });

  it('registers the GET /:id/read endpoint for book streaming', () => {
    expect(hasRoute(publicBookRouter, 'get', '/:id/read')).toBe(true);
  });

  it('keeps authentication, book.view, and university verification on the read route', () => {
    const route = publicBookRouter.stack.find(
      (layer) => layer.route?.path === '/:id/read'
    ).route;
    const handlers = route.stack.map((layer) => layer.handle);

    expect(handlers[0]).toBe(protect);
    expect(handlers[1]).toEqual(expect.any(Function));
    expect(handlers[2]).toBe(requireUniversityVerification);
    expect(handlers[3]).toBe(readEbook);
  });

  it('generates a signed ebook URL with credentials when requested', async () => {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'demo',
      api_key: process.env.CLOUDINARY_API_KEY || '1234567890',
      api_secret: process.env.CLOUDINARY_API_SECRET || 'secret',
    });
    const { getSignedEbookUrl } = await import('../utils/cloudinaryFiles.js');
    const signedUrl = getSignedEbookUrl('uniso/ebooks/testpdf', { expiresInSeconds: 60 });
    expect(signedUrl).toContain('public_id=uniso%2Febooks%2Ftestpdf');
    expect(signedUrl).toContain('api_key=');
    expect(signedUrl).toContain('signature=');
  });
});

describe('reservation router', () => {
  it('registers /createReserve endpoint', () => {
    expect(hasRoute(reservationRouter, 'post', '/createReserve')).toBe(true);
  });

  it('registers /today endpoint', () => {
    expect(hasRoute(reservationRouter, 'get', '/today')).toBe(true);
  });

  it('registers /meta endpoint', () => {
    expect(hasRoute(reservationRouter, 'get', '/meta')).toBe(true);
  });

  it('registers /seat/:seatId/slots endpoint', () => {
    expect(hasRoute(reservationRouter, 'get', '/seat/:seatId/slots')).toBe(true);
  });
});
