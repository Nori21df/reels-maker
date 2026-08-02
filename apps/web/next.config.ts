import type { NextConfig } from "next";

const config: NextConfig = {
  experimental: { externalDir: true },
  serverExternalPackages: ["@prisma/client", "@faceless/prisma", "ioredis"],
};
export default config;
