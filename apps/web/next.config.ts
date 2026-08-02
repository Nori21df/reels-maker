import type { NextConfig } from "next";

const config: NextConfig = {
  experimental: { externalDir: true },
  serverExternalPackages: ["@prisma/client", "@faceless/prisma-phase3", "ioredis"],
};
export default config;
