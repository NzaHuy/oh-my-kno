import type { NextConfig } from 'next';
import { parseWebServerEnv } from './src/lib/env';

const env = parseWebServerEnv();

const nextConfig: NextConfig = {
  output: 'standalone',
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${env.API_INTERNAL_URL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
