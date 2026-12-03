export const dynamic = "force-dynamic";

// The page itself runs on the server only to read which tab address was asked for: the proxy puts it into a request
// header, because every tab address is rewritten to this one page. The game and everything that depends on the save
// or the account stay in app/game-page.tsx and render exactly as before.
import { headers } from "next/headers";
import GamePage from "./game-page";
import { TAB_HEADER, tabFromHeader } from "./tab-routes";

export default async function Home() { return <GamePage initialTab={tabFromHeader((await headers()).get(TAB_HEADER))} />; }
