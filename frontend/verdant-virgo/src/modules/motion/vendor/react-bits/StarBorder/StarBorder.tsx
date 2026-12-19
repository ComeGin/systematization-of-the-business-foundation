// 出典: React Bits「StarBorder」（https://reactbits.dev/r/StarBorder-TS-TW.json）。2026-12-18 にレジストリの JSON から写した原本（Task 9B）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md（上流の LICENSE.md の写し。2026-12-17）。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
// このサイトでの使い方（islands/StarBorderIsland.tsx）: CTA バナーの縁を星が巡る装飾の層（as="div"。中身なし。aria-hidden の層の中）。
// 色は包みがパレットの変数から読んで渡す（canvas はCSS の変数を読めないため）。
'use client';

import React, { useEffect, useRef } from 'react';
import { LIGHT, ROOT, THEMES, mountStarBorder, settingsFor, type Settings, type StarBorderHover, type StarBorderTheme } from './star-border';

export type { StarBorderHover, StarBorderTheme } from './star-border';

type StarBorderOwnProps = {
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  color?: string;
  trailColor?: string;
  duration?: number;
  thickness?: number;
  radius?: number;
  trailLength?: number;
  stars?: number;
  glow?: number;
  sparkle?: boolean;
  direction?: 'clockwise' | 'counterclockwise';
  hover?: StarBorderHover;
  clickPulse?: boolean;
  theme?: StarBorderTheme;
  backgroundColor?: string;
  textColor?: string;
  borderColor?: string;
  /** a11y: true の間は rAF を回さず、その時点の絵で止まる（一時停止のボタン。2.2.2）。原本に無い */
  paused?: boolean;
};

export type StarBorderProps<T extends React.ElementType = 'button'> = StarBorderOwnProps & {
  as?: T;
} & Omit<React.ComponentPropsWithoutRef<T>, keyof StarBorderOwnProps | 'as'>;

const StarBorder = <T extends React.ElementType = 'button'>({
  as,
  children,
  className = '',
  style,
  color,
  trailColor,
  duration = 4,
  thickness = 1,
  radius = 12,
  trailLength = 0.3,
  stars = 1,
  glow = 0.6,
  sparkle = false,
  direction = 'clockwise',
  hover = 'lap',
  clickPulse = true,
  theme = 'dark',
  backgroundColor,
  textColor,
  borderColor,
  paused = false,
  ...rest
}: StarBorderProps<T>) => {
  const tag = as || 'button';
  const Component = tag as unknown as React.FC<Record<string, unknown>>;
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const palette = THEMES[theme] ?? THEMES.dark;
  const settings: Settings = settingsFor({
    color,
    trailColor,
    duration,
    thickness,
    radius,
    trailLength,
    stars,
    glow,
    sparkle,
    direction,
    hover,
    clickPulse,
    theme,
    paused
  });
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // 2026-12-19（Task 10C の修正 1）: 原本の useEffect の中身は star-border.ts の mountStarBorder へ移した（StarOnce と共有する）
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return undefined;
    const engine = mountStarBorder(root, canvas, () => settingsRef.current);
    if (!engine) return undefined;
    wakeRef.current = engine.wake;
    return () => {
      wakeRef.current = null;
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    wakeRef.current?.();
  });

  return (
    <Component
      ref={rootRef}
      className={`${ROOT}${tag === 'button' || tag === 'a' ? ' cursor-pointer' : ''}${className ? ` ${className}` : ''}`}
      style={
        {
          '--star-border-radius': `${settings.radius}px`,
          '--star-border-thickness': `${settings.thickness}px`,
          '--star-border-surface': backgroundColor ?? palette.surface,
          '--star-border-text': textColor ?? palette.text,
          '--star-border-track': borderColor ?? palette.track,
          ...style
        } as React.CSSProperties
      }
      {...(tag === 'button' && (rest as { type?: string }).type === undefined ? { type: 'button' } : null)}
      {...rest}
    >
      <canvas ref={canvasRef} className={LIGHT} aria-hidden="true" />
      {children}
    </Component>
  );
};

export default StarBorder;
