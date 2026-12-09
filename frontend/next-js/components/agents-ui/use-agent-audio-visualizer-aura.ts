// 上流: livekit/components-js packages/shadcn/hooks/agents-ui/use-agent-audio-visualizer-aura.ts（Agents UI。2026-12-10 に取得）。
// 変更は import の行き先（@/hooks/agents-ui/ → ./）と、speed を effect の setState から描画の中の導出に変えたこと（lint の react-hooks/set-state-in-effect）。差分の一覧は README.md
import { useEffect, useRef, useState, useCallback } from 'react';
import { type LocalAudioTrack, type RemoteAudioTrack } from 'livekit-client';
import {
  type AnimationPlaybackControlsWithThen,
  type ValueAnimationTransition,
  animate,
  useMotionValue,
  useMotionValueEvent,
} from 'motion/react';
import {
  type AgentState,
  type TrackReference,
  type TrackReferenceOrPlaceholder,
  useTrackVolume,
} from '@livekit/components-react';
import {
  type AgentMotionPreference,
  pulseForMotion,
  speedForMotion,
  useAgentMotion,
  voiceForMotion,
} from './use-agent-motion';

const DEFAULT_SPEED = 10;
const DEFAULT_AMPLITUDE = 2;
const DEFAULT_FREQUENCY = 0.5;
const DEFAULT_SCALE = 0.2;
const DEFAULT_BRIGHTNESS = 1.5;
const DEFAULT_TRANSITION: ValueAnimationTransition = { duration: 0.5, ease: 'easeOut' };
const DEFAULT_PULSE_TRANSITION: ValueAnimationTransition = {
  duration: 0.35,
  ease: 'easeOut',
  repeat: Infinity,
  repeatType: 'mirror',
};

/** 状態ごとの流れの速さ（上流の effect の switch の setSpeed と同じ値）。状態が無いときは初期値 */
function speedForState(state: AgentState | undefined): number {
  switch (state) {
    case 'idle':
    case 'failed':
    case 'disconnected':
      return 10;
    case 'listening':
    case 'pre-connect-buffering':
      return 20;
    case 'thinking':
    case 'connecting':
    case 'initializing':
      return 30;
    case 'speaking':
      return 70;
    default:
      return DEFAULT_SPEED;
  }
}

function useAnimatedValue<T>(initialValue: T) {
  const [value, setValue] = useState(initialValue);
  const motionValue = useMotionValue(initialValue);
  const controlsRef = useRef<AnimationPlaybackControlsWithThen | null>(null);
  useMotionValueEvent(motionValue, 'change', (value) => setValue(value as T));

  const animateFn = useCallback(
    (targetValue: T | T[], transition: ValueAnimationTransition) => {
      controlsRef.current = animate(motionValue, targetValue, transition);
    },
    [motionValue],
  );

  return { value, motionValue, controls: controlsRef, animate: animateFn };
}

export function useAgentAudioVisualizerAura(
  state: AgentState | undefined,
  audioTrack?: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder,
  volumeProp?: number,
  motionPreference: AgentMotionPreference = 'auto',
) {
  const motion = useAgentMotion(motionPreference);
  // 上流は effect の中で setSpeed していた（react-hooks/set-state-in-effect に掛かる）。値は state と motion だけで決まるので、描画の中で導く
  const speed = speedForMotion(speedForState(state), motion);
  const {
    value: scale,
    animate: animateScale,
    motionValue: scaleMotionValue,
  } = useAnimatedValue(DEFAULT_SCALE);
  const { value: amplitude, animate: animateAmplitude } = useAnimatedValue(DEFAULT_AMPLITUDE);
  const { value: frequency, animate: animateFrequency } = useAnimatedValue(DEFAULT_FREQUENCY);
  const { value: brightness, animate: animateBrightness } = useAnimatedValue(DEFAULT_BRIGHTNESS);
  // The brightness pulse: calm makes it slow and shallow, still holds the middle
  const pulseBrightness = useCallback(
    (from: number, to: number) => {
      const { target, transition } = pulseForMotion(from, to, DEFAULT_PULSE_TRANSITION, motion);
      animateBrightness(target, transition);
    },
    [motion, animateBrightness],
  );

  const trackVolume = useTrackVolume(audioTrack as TrackReference, {
    fftSize: 512,
    smoothingTimeConstant: 0.55,
  });
  const volume = volumeProp ?? trackVolume;

  useEffect(() => {
    switch (state) {
      case 'idle':
      case 'failed':
      case 'disconnected':
        animateScale(0.2, DEFAULT_TRANSITION);
        animateAmplitude(1.2, DEFAULT_TRANSITION);
        animateFrequency(0.4, DEFAULT_TRANSITION);
        animateBrightness(1.0, DEFAULT_TRANSITION);
        return;
      case 'listening':
      case 'pre-connect-buffering':
        animateScale(
          0.3,
          motion === 'full' ? { type: 'spring', duration: 1.0, bounce: 0.35 } : DEFAULT_TRANSITION,
        );
        animateAmplitude(1.0, DEFAULT_TRANSITION);
        animateFrequency(0.7, DEFAULT_TRANSITION);
        pulseBrightness(1.5, 2.0);
        return;
      case 'thinking':
      case 'connecting':
      case 'initializing':
        animateScale(0.3, DEFAULT_TRANSITION);
        animateAmplitude(0.5, DEFAULT_TRANSITION);
        animateFrequency(1, DEFAULT_TRANSITION);
        pulseBrightness(0.5, 2.5);
        return;
      case 'speaking':
        animateScale(0.3, DEFAULT_TRANSITION);
        animateAmplitude(0.75, DEFAULT_TRANSITION);
        animateFrequency(1.25, DEFAULT_TRANSITION);
        animateBrightness(1.5, DEFAULT_TRANSITION);
        return;
    }
  }, [
    state,
    motion,
    pulseBrightness,
    animateScale,
    animateAmplitude,
    animateFrequency,
    animateBrightness,
  ]);

  useEffect(() => {
    if (
      state === 'speaking' &&
      volume > 0 &&
      motion !== 'still' &&
      !scaleMotionValue.isAnimating()
    ) {
      // Size follows the voice; calm keeps a small share of it around the resting size
      animateScale(voiceForMotion(0.3, 0.2 + 0.2 * volume, motion), { duration: 0 });
    }
  }, [
    state,
    volume,
    motion,
    scaleMotionValue,
    animateScale,
    animateAmplitude,
    animateFrequency,
    animateBrightness,
  ]);

  return {
    speed,
    scale,
    amplitude,
    frequency,
    brightness,
  };
}
