import type { NextResponse } from "next/server";
import { APP_USER_SESSION_COOKIE } from "@/application/use-cases/app-users/app-user-auth";

export function setAppUserSessionCookie(
  response: NextResponse,
  token: string,
  expiresAt: string,
): void {
  response.cookies.set(APP_USER_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(expiresAt),
  });
}

export function clearAppUserSessionCookie(response: NextResponse): void {
  response.cookies.set(APP_USER_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
