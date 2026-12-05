"use client";

import { useEffect, useRef } from "react";

import { createEngine, type Engine, type EngineOptions } from "@/lib/game/engine";
import { createInput, type Input, type InputOptions } from "@/lib/game/input";

/**
 * What a game hands the canvas: logical size and a factory that receives
 * the engine and input and returns the per-frame `update`/`render` pair.
 * The factory runs once per mount; game state lives inside it.
 */
export interface GameDefinition {
  W: number;
  H: number;
  create(engine: Engine, input: Input): {
    update(dt: number): void;
    render(ctx: CanvasRenderingContext2D): void;
    dispose?(): void;
  };
  engine?: EngineOptions;
  input?: InputOptions;
}

export interface GameCanvasProps {
  game: GameDefinition;
  /** Stop the loop (menus, result screens that should freeze the scene). */
  paused?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * React wrapper over the guarded game runtime (lib/game): one
 * requestAnimationFrame loop with a 50 ms delta clamp, pointer + keyboard
 * input, a devicePixelRatio-capped backing store, a canvas that fits this
 * element (size it with CSS; `100dvh` minus the safe-area insets is the
 * Base App layout), and a loop that pauses while the tab is hidden.
 *
 * `game` is read once on mount: define it at module level or memoise it.
 * Write game logic inside `game.create`, not in React state; surface what
 * the UI needs through callbacks the definition closes over.
 */
export function GameCanvas({ game, paused = false, className, ariaLabel = "Game" }: GameCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const gameRef = useRef(game);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const def = gameRef.current;
    const engine = createEngine(mount, def.W, def.H, def.engine);
    const input = createInput(engine.canvas, def.input);
    engine.canvas.setAttribute("role", "application");
    engine.canvas.setAttribute("aria-label", ariaLabel);
    const instance = def.create(engine, input);
    engine.run((dt) => instance.update(dt), (ctx) => instance.render(ctx));
    engineRef.current = engine;
    return () => {
      instance.dispose?.();
      input.dispose();
      engine.dispose();
      engineRef.current = null;
    };
  }, [ariaLabel]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (paused) engine.stop();
    else engine.resume();
  }, [paused]);

  return (
    <div
      ref={mountRef}
      className={className}
      style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", minHeight: 0, overflow: "hidden" }}
    />
  );
}
