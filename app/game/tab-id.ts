// A tab id for writers that run without the game (the account screen in the page shell, Audit P13). The game uses its own
// TAB_ID from ./storage; both only name a writer in the save intent (docs/save-coordination.md).
export const PAGE_TAB_ID = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
