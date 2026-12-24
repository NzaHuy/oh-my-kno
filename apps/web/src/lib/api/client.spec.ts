import { describe, expect, it, vi } from 'vitest';
import { apiClient } from './client';

describe('apiClient', () => {
  it('sends same-origin /api/* requests with credentials included', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', timestamp: '2026-12-19T00:00:00.000Z' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const { data, response } = await apiClient.GET('/api/health', {
      baseUrl: 'http://localhost:3000',
      fetch: fetchMock,
    });

    expect(response.status).toBe(200);
    expect(data).toEqual({
      status: 'ok',
      timestamp: '2026-12-19T00:00:00.000Z',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [request] = fetchMock.mock.calls[0] ?? [];
    expect(request).toBeInstanceOf(Request);
    if (request instanceof Request) {
      expect(new URL(request.url, 'http://localhost').pathname).toBe('/api/health');
      expect(request.credentials).toBe('include');
    }
  });
});
