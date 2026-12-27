// Only ever imported dynamically, by the page shell next to the game (app/page.tsx). Because the card data is then
// reached from two dynamic imports, the bundler puts it into a chunk of its own: a release that changes only game
// code keeps that chunk's file name, so returning players revalidate it instead of downloading it again.
export * from "./fc26-player-pool";
export * from "./fc27-positions";
export * from "./fc27-ratings";
export * from "./fc27-added-players";
export * from "./fc27-women-pool";
