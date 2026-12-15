import type { AppUser, NatureAppUser } from "@/domain/entities/app-user";

/** AppUser exposé au client (aucun secret, aucun identifiant interne sensible). */
export type AppUserDto = AppUser;
export type { NatureAppUser };
