import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "api.worldoftanks.eu" },
      { protocol: "http", hostname: "api.worldoftanks.eu" },
      { protocol: "https", hostname: "**.wgcdn.co" },
      { protocol: "https", hostname: "**.worldoftanks.eu" },
    ],
  },
};

export default nextConfig;
