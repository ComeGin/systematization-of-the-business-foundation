// motion モジュールの公開口（計画書 P-10 と「インタラクションデザイン」）。ページ・レイアウトはここのラッパーだけを使う。
// 水和の指示（client:*）はラッパーの .astro が持つ。置く側は client:* を書かない（Mobile で読まない条件などを置き場所ごとにばらつかせない）。
// React Bits の原本は vendor/react-bits/ にあり、直接 import しない。island の中から使う部品は ./client から。
export { default as MotionNav } from "./components/MotionNav.astro";
export { default as MorphGallery } from "./components/MorphGallery.astro";
export { default as MotionBlobs } from "./components/MotionBlobs.astro";
export { default as MotionPauseFor } from "./components/MotionPauseFor.astro";
export { default as HeroHeading } from "./sections/hero/HeroHeading.astro";
export { default as Tilt3d } from "./sections/card3d/Tilt3d.astro";
export { default as Tilt3dList } from "./sections/card3d/Tilt3dList.astro";
export { default as ToolMarquee } from "./sections/marquee3d/ToolMarquee.astro";
export { default as Pin3d } from "./sections/pin3d/Pin3d.astro";
export { default as StatRow } from "./sections/stats/StatRow.astro";
export { default as GlobeOsaka } from "./sections/globe3d/GlobeOsaka.astro";
export { default as Reveal } from "./sections/reveal/Reveal.astro";
export { default as CountUp } from "./sections/stats/CountUp.astro";
export { default as CtaGlow } from "./sections/cta/CtaGlow.astro";
// 2026-12-18 19:25（Task 10C の Step 4c）: CTA の帯の縁を星が 1 周だけ巡る（StarBorder。5 秒より短い）
export { default as StarOnce } from "./sections/cta/StarOnce.astro";
export { default as ReadingProgress } from "./sections/blog-content/ReadingProgress.astro";
export { default as TocTracker } from "./sections/blog-content/TocTracker.astro";
// React Bits の部品の包み（2026-12-17 の Task 9。採否と理由は vendor/react-bits/README.md）
export { default as ScrollStack } from "./sections/react-bits/ScrollStack.astro";
export { default as SpotlightCard } from "./sections/react-bits/SpotlightCard.astro";
export { default as Magnet } from "./sections/react-bits/Magnet.astro";
export { default as ClickSpark } from "./sections/react-bits/ClickSpark.astro";
export { default as BlurText } from "./sections/react-bits/BlurText.astro";
export { default as LogoLoop } from "./sections/react-bits/LogoLoop.astro";
// 2026-12-18（Task 10C。設計書 4.7 節）: editorial の部品（Swipe・IndexList・KeyFigure・ChapterHead・Pull・Gallery）が使う包み
export { default as SwipeCarousel } from "./sections/react-bits/SwipeCarousel.astro";
export { default as AnimatedIndexList } from "./sections/react-bits/AnimatedIndexList.astro";
export { default as CounterValue } from "./sections/react-bits/CounterValue.astro";
export { default as ShuffleNumber } from "./sections/react-bits/ShuffleNumber.astro";
export { default as ScrollRevealText } from "./sections/react-bits/ScrollRevealText.astro";
export { default as BentoGallery } from "./sections/react-bits/BentoGallery.astro";
// 2026-12-18（Task 9B）: 以前の見せ物（2026-10-19 に別の部品集から写したもの）を React Bits に替えた（対応表は vendor/react-bits/README.md）
export { default as DepthText } from "./sections/react-bits/DepthText.astro";
// 2026-12-18（Task 9C）: 20 組の技法を網羅する部品（対応表は vendor/react-bits/README.md）。自作の 2 つは techniques/ に置く
export { default as LiquidEther } from "./sections/react-bits/LiquidEther.astro";
export { default as SpriteSheet } from "./techniques/sprite-sheet/SpriteSheet.astro";
export { default as TrimPath } from "./techniques/trim-path/TrimPath.astro";
export { default as MotionPath } from "./techniques/motion-path/MotionPath.astro";
export { default as Wipe } from "./techniques/wipe/Wipe.astro";
export { default as MatchCut } from "./techniques/match-cut/MatchCut.astro";
// 2026-12-20（Task 13B）: トップの章 06 の輪の上を進む光（React Bits の CometDial の描き方）。置く側（editorial の LoopOrbit）が進み具合を渡す
export { default as CometRing } from "./techniques/comet-ring/CometRing.astro";
export * from "./client";
export type {
  MotionNavLink,
  MotionNavProps,
  MorphGalleryItem,
  MorphGalleryProps,
  MotionBlobsProps,
  MotionPauseForProps,
  HeroHeadingProps,
  Tilt3dProps,
  ToolMarqueeProps,
  Pin3dProps,
  StatRowProps,
  GlobeOsakaProps,
  RevealProps,
  CountUpProps,
  CtaGlowProps,
  TocTrackerProps,
  SurfaceTone,
  MotionPauseCopy,
  ScrollStackCard,
  ScrollStackProps,
  SpotlightCardProps,
  MagnetProps,
  ClickSparkProps,
  BlurTextProps,
  DepthTextProps,
  LogoLoopItem,
  LogoLoopProps,
  LiquidEtherProps,
  SpriteSheetProps,
  TrimPathProps,
  CometRingProps,
  MotionPathProps,
  WipeProps,
  MatchCutProps,
  SwipeCarouselProps,
  AnimatedIndexItem,
  AnimatedIndexListProps,
  CounterValueProps,
  ShuffleNumberProps,
  ScrollRevealTextProps,
  BentoGalleryItem,
  BentoGalleryProps,
} from "./lib/types";
export type { MotionZone } from "./lib/zone";
