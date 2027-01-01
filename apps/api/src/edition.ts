// Edition seam (community): no pro routes exist in this tree.
// registerProRoutes is an empty shell; core flows run without the
// optional pro hooks (see core/context.ts ProHooks).
import type { App, ProContext } from './core/context.js';

export function registerProRoutes(_app: App, _ctx: ProContext) {}
