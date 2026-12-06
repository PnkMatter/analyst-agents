import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  experimental: {
    typedRoutes: false,
  },
};

export default nextConfig;
