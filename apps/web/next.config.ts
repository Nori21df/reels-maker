import type { NextConfig } from "next";

const config: NextConfig = {
  experimental: { externalDir: true },
  serverExternalPackages: ["@prisma/client", "@faceless/prisma-phase4", "ioredis"],
};
export default config;
