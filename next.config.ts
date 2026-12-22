import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // the link-preview image and the invitation PDFs (guests' and the blank one) read these files at runtime
  outputFileTracingIncludes: {
    '/i/**': ['./src/og/**/*'],
    '/preview/**': ['./src/og/**/*'],
  },
};

export default nextConfig;
