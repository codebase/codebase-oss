import { GameApp } from "./GameApp";

/**
 * The Game recipe starter lives at /game so the default starter in
 * app/page.tsx stays untouched for the other recipes. When the build is a
 * game, make this the home page: render <GameApp /> from app/page.tsx (see
 * app/game/AGENTS.md).
 */
export default function GamePage() {
  return <GameApp />;
}
