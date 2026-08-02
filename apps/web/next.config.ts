import type { NextConfig } from "next";

const config: NextConfig = {
  experimental: { externalDir: true },
  serverExternalPackages: ["@prisma/client", "ioredis"],
};
export default config;

