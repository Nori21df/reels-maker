import { Prisma } from "@faceless/prisma-phase4";

export async function withSerializableRetry<T>(callback: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try { return await callback(); }
    catch (error) {
      lastError = error;
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034" || attempt === maxAttempts - 1) throw error;
    }
  }
  throw lastError;
}