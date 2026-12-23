/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai from "../ai.js";
import type * as aiRules from "../aiRules.js";
import type * as analyses from "../analyses.js";
import type * as auth from "../auth.js";
import type * as crypto from "../crypto.js";
import type * as exercises from "../exercises.js";
import type * as hevy from "../hevy.js";
import type * as http from "../http.js";
import type * as shared from "../shared.js";
import type * as writes from "../writes.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ai: typeof ai;
  aiRules: typeof aiRules;
  analyses: typeof analyses;
  auth: typeof auth;
  crypto: typeof crypto;
  exercises: typeof exercises;
  hevy: typeof hevy;
  http: typeof http;
  shared: typeof shared;
  writes: typeof writes;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
