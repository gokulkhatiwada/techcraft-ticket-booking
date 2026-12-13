import type { User, UsersResponse } from "@techcraft/shared";
import { notFound } from "../../lib/errors.js";
import * as repo from "./user.repository.js";

export async function listUsers(): Promise<UsersResponse> {
    return repo.listUsers();
}

export async function getUser(id: string): Promise<User> {
    const user = await repo.findUserById(id);
    if (!user) throw notFound("User");
    return user;
}