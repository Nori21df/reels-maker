import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { z } from "zod";
import { db } from "@faceless/db";

const credentialsSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(1),
});

const providers = [
  Credentials({
    name: "Local development",
    credentials: {
      email: { label: "Email", type: "email" },
      name: { label: "Name", type: "text" },
      password: { label: "Development password", type: "password" },
    },
    async authorize(credentials) {
      const localCredentialsAllowed = process.env.DEV_AUTH_ENABLED === "true"
        && (process.env.NODE_ENV !== "production" || process.env.DEV_AUTH_ALLOW_PRODUCTION === "true");
      if (!localCredentialsAllowed) return null;
      const parsed = credentialsSchema.safeParse(credentials);
      if (!parsed.success || parsed.data.password !== process.env.DEV_AUTH_PASSWORD) return null;
      const user = await db.user.upsert({
        where: { email: parsed.data.email.toLowerCase() },
        create: { email: parsed.data.email.toLowerCase(), name: parsed.data.name },
        update: { name: parsed.data.name },
      });
      return { id: user.id, email: user.email, name: user.name };
    },
  }),
];

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(Google({ clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }) as never);
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  secret: process.env.AUTH_SECRET,
  providers,
  pages: { signIn: "/login" },
  session: { strategy: "jwt" },
  callbacks: {
    async signIn({ user }) {
      if (!user.email) return false;
      await db.user.upsert({ where: { email: user.email.toLowerCase() }, create: { email: user.email.toLowerCase(), name: user.name }, update: { name: user.name } });
      return true;
    },
    async jwt({ token, user }) {
      if (user?.id) token.userId = user.id;
      if (!token.userId && token.email) {
        const databaseUser = await db.user.findUnique({ where: { email: token.email.toLowerCase() }, select: { id: true } });
        token.userId = databaseUser?.id;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.userId) session.user.id = String(token.userId);
      return session;
    },
  },
});
