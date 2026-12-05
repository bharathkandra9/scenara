import { ApiError } from "../../api/client";

/** Whether a load failed because the thing does not exist or is not shared with the user. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.code === "not_found";
}
