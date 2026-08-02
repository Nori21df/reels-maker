"use server";

import { AuthError } from "next-auth";
import { signIn } from "../../auth";

export async function loginAction(_: { error?: string }, formData: FormData) {
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      name: formData.get("name"),
      password: formData.get("password"),
      redirectTo: String(formData.get("callbackUrl") || "/dashboard"),
    });
    return {};
  } catch (error) {
    if (error instanceof AuthError) return { error: "Email, name, or development password is incorrect." };
    throw error;
  }
}

