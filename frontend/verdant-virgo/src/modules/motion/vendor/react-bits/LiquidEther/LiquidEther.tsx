// 出典: React Bits「LiquidEther」（https://reactbits.dev/r/LiquidEther-TS-TW.json）。2026-12-18 にレジストリの JSON から写した（Task 9C）。
// 著作権表示と許諾文（MIT + Commons Clause。Copyright (c) 2026 David Haz）は vendor/react-bits/LICENSE.md（上流の LICENSE.md の写し。2026-12-17）。
// a11y・性能・色のための変更には「// a11y:」「// perf:」「// token:」の印を付ける（計画書 P-10）。
//
// 素の WebGL2 で、速度の場を GPU で解く流体（Navier–Stokes。splat → smooth → divergence → pressure〈32 回〉→ project → advect）。
// 浮動小数の描き先（RG16F・R16F）を 2 枚ずつ持って入れ替える ping-pong（GPGPU）と、表示の pass（双三次の標本・色の帯の texture・粒の dithering）
// と、後処理の pass（表示を RGBA8 の描き先に描いてから、ぼかし〈9 点〉の光・周辺減光・明るさの上限をかけて画面に合成する）の
// 3 段の描画の流れ（render pipeline）。20 組の技法の 6（後処理）・19・20 を受け持つ（vendor/react-bits/README.md の対応表）。
// 依存は react だけ（three も ogl も使わない）。
//
// 原本との違い:
// - a11y: paused（一時停止のボタン。MotionPause）の間は rAF を止める。止めた時点の絵がそのまま残る。
// - a11y: 自動の流れの速さ（autoSpeed）を timing.ts の MAX_AUTO_SPEED までに丸め、突風の式の数を timing.ts の名前にした
//   （明るさの脈が 1 秒に 3 回を超えない。単体テストで確かめる。2.3.1）。
// - a11y: stirRef（キーボードのフォーカスでもかき混ぜる入口。hover と同じ反応。包みの LiquidEtherIsland が呼ぶ）。
// - perf: onStatus で、描けない端末（WebGL2・浮動小数の描き先・shader の組み立てのどれかが無い）を包みに知らせ、静止画のままにする
//   （原本は黙って何も描かない）。最初の 1 枚を描いたら ready を知らせ、包みが静止画と入れ替える。
// - perf: 外す（unmount）ときに WEBGL_lose_context で文脈を手放す（ClientRouter の行き来で文脈が積もり、Chrome が古い順に
//   〈常駐の工房の舞台を〉落とすのを防ぐ）。文脈の作り直し（generation）のときは手放さない。powerPreference は既定のまま（低電力の GPU でよい）。
// - a11y: 後処理の pass（POST）を足した。maxLuminance で、上に重ねる白い文字が 4.5:1 を保つ明るさの上限をかけられる
//   （CTABanner の装飾〈包みの variant="decoration"〉で使う）。周辺減光（vignette）と光（glow）は控えめの既定値。
// - さまよう点（wander）の角速度は timing.ts の WANDER_RATES を使う（単体テストが本物の値を確かめる）。
// - 色（colors）は包みがパレットの変数（cssColor）から渡す（token。原本の紫の既定値は使わない）。
import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import { AUTO_PHASE_RATE, clampAutoSpeed, gust as gustAt, wanderOffset } from './timing';

export interface LiquidEtherProps {
  colors?: string[];
  intensity?: number;
  mouseForce?: number;
  cursorSize?: number;
  persistence?: number;
  viscosity?: number;
  resolution?: number;
  bounceEdges?: boolean;
  clickBurst?: boolean;
  autoDemo?: boolean;
  autoSpeed?: number;
  autoIntensity?: number;
  autoResumeDelay?: number;
  intro?: boolean;
  lightMode?: boolean;
  backgroundColor?: string;
  maxDevicePixelRatio?: number;
  className?: string;
  style?: CSSProperties;
  /** a11y: true の間は rAF を止める（一時停止のボタン） */
  paused?: boolean;
  /** perf: 描けない端末（unsupported）と、最初の 1 枚を描いたこと（ready）を知らせる */
  onStatus?: (status: 'ready' | 'unsupported') => void;
  /** a11y: 画面の座標（clientX・clientY）の点でかき混ぜる関数を入れる入口（キーボードのフォーカスで hover と同じ反応にする） */
  stirRef?: MutableRefObject<((clientX: number, clientY: number) => void) | null>;
  /** a11y: 後処理で、画面に出す色の相対輝度（WCAG）の上限（0〜1。既定 1 は上限なし）。白い文字を重ねるとき 4.5:1 を保つ */
  maxLuminance?: number;
  /** 後処理の周辺減光の強さ（0〜1。既定 0.3） */
  vignette?: number;
  /** 後処理の光（ぼかした絵を足す量。0〜1。既定 0.35） */
  glow?: number;
}

interface Settings {
  colors: string[];
  paletteKey: string;
  intensity: number;
  force: number;
  radius: number;
  persistence: number;
  viscosity: number;
  resolution: number;
  walls: boolean;
  clickBurst: boolean;
  autoDemo: boolean;
  autoSpeed: number;
  autoIntensity: number;
  autoResumeDelay: number;
  intro: boolean;
  light: boolean;
  background: number[];
  maxRatio: number;
  paused: boolean;
  maxLuminance: number;
  vignette: number;
  glow: number;
}

interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture | null;
  framebuffer: WebGLFramebuffer | null;
}

interface Splat {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  vx: number;
  vy: number;
  radius: number;
}

type Point = [number, number];
type TargetName = 'velocity' | 'velocityNext' | 'divergence' | 'pressure' | 'pressureNext';
type ProgramName = 'splat' | 'smooth' | 'divergence' | 'pressure' | 'project' | 'advect' | 'display' | 'post';

const PIXEL_BUDGET = 2.4e6;
const MAX_CELLS = 140000;
const PRESSURE_STEPS = 32;
const PALETTE_SIZE = 256;

const VERTEX = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vUv = corners[gl_VertexID] * 0.5 + 0.5;
  gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);
}`;

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uTexel;
`;

const SPLAT = `${HEADER}
uniform sampler2D uVelocity;
uniform vec2 uSize;
uniform vec4 uSegment;
uniform vec2 uForce;
uniform float uRadius;

float segment(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  return length(p - a - ab * t);
}

void main() {
  float d = segment(vUv * uSize, uSegment.xy, uSegment.zw) / uRadius;
  vec2 velocity = texture(uVelocity, vUv).xy + uForce * exp(-d * d * 6.0);
  fragColor = vec4(velocity, 0.0, 1.0);
}`;

const SMOOTH = `${HEADER}
uniform sampler2D uVelocity;
uniform float uAmount;

void main() {
  vec2 center = texture(uVelocity, vUv).xy;
  vec2 around =
    texture(uVelocity, vUv - vec2(uTexel.x, 0.0)).xy +
    texture(uVelocity, vUv + vec2(uTexel.x, 0.0)).xy +
    texture(uVelocity, vUv - vec2(0.0, uTexel.y)).xy +
    texture(uVelocity, vUv + vec2(0.0, uTexel.y)).xy;
  fragColor = vec4(mix(center, around * 0.25, uAmount), 0.0, 1.0);
}`;

const DIVERGENCE = `${HEADER}
uniform sampler2D uVelocity;
uniform float uWalls;

void main() {
  vec2 center = texture(uVelocity, vUv).xy;
  float left = texture(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
  float right = texture(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
  float down = texture(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
  float up = texture(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
  float edge = uWalls > 0.5 ? -1.0 : 0.0;
  if (vUv.x - uTexel.x < 0.0) left = edge * center.x;
  if (vUv.x + uTexel.x > 1.0) right = edge * center.x;
  if (vUv.y - uTexel.y < 0.0) down = edge * center.y;
  if (vUv.y + uTexel.y > 1.0) up = edge * center.y;
  fragColor = vec4(0.5 * (right - left + up - down), 0.0, 0.0, 1.0);
}`;

const EDGE = `
uniform float uWalls;

float pressureAt(sampler2D field, vec2 uv) {
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return texture(field, uv).x * mix(inside.x * inside.y, 1.0, uWalls);
}
`;

const PRESSURE = `${HEADER}
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
${EDGE}
void main() {
  vec2 reach = uTexel * 2.0;
  float sum =
    pressureAt(uPressure, vUv - vec2(reach.x, 0.0)) +
    pressureAt(uPressure, vUv + vec2(reach.x, 0.0)) +
    pressureAt(uPressure, vUv - vec2(0.0, reach.y)) +
    pressureAt(uPressure, vUv + vec2(0.0, reach.y));
  fragColor = vec4(sum * 0.25 - texture(uDivergence, vUv).x, 0.0, 0.0, 1.0);
}`;

const PROJECT = `${HEADER}
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
${EDGE}
void main() {
  float left = pressureAt(uPressure, vUv - vec2(uTexel.x, 0.0));
  float right = pressureAt(uPressure, vUv + vec2(uTexel.x, 0.0));
  float down = pressureAt(uPressure, vUv - vec2(0.0, uTexel.y));
  float up = pressureAt(uPressure, vUv + vec2(0.0, uTexel.y));
  vec2 velocity = texture(uVelocity, vUv).xy - 0.5 * vec2(right - left, up - down);
  fragColor = vec4(velocity, 0.0, 1.0);
}`;

const ADVECT = `${HEADER}
uniform sampler2D uVelocity;
uniform vec2 uStep;
uniform float uKeep;
uniform float uWalls;

vec2 at(vec2 uv) {
  vec2 outside = max(-uv, uv - 1.0) / uTexel;
  float open = clamp(1.0 - max(outside.x, outside.y) / 1.5, 0.0, 1.0);
  return texture(uVelocity, uv).xy * mix(open, 1.0, uWalls);
}

void main() {
  vec2 start = vUv - at(vUv) * uStep;
  vec2 back = start + at(start) * uStep;
  vec2 corrected = vUv - (back - vUv) * 0.5;
  vec2 origin = corrected - at(corrected) * uStep;
  vec2 a = at(origin + vec2(-0.5, -0.5) * uTexel);
  vec2 b = at(origin + vec2(0.5, -0.5) * uTexel);
  vec2 c = at(origin + vec2(-0.5, 0.5) * uTexel);
  vec2 d = at(origin + vec2(0.5, 0.5) * uTexel);
  vec2 velocity = clamp(at(origin), min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
  fragColor = vec4(velocity * uKeep, 0.0, 1.0);
}`;

const DISPLAY = `${HEADER}
uniform sampler2D uVelocity;
uniform sampler2D uPalette;
uniform vec2 uSimSize;
uniform float uSpeedScale;
uniform float uLight;
uniform vec4 uBackground;

vec2 velocityAt(vec2 uv) {
  vec2 st = uv * uSimSize - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
  vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / uSimSize;
  vec2 h1 = (i + 1.5 + w3 / g1) / uSimSize;
  vec2 a = texture(uVelocity, vec2(h0.x, h0.y)).xy;
  vec2 b = texture(uVelocity, vec2(h1.x, h0.y)).xy;
  vec2 c = texture(uVelocity, vec2(h0.x, h1.y)).xy;
  vec2 d = texture(uVelocity, vec2(h1.x, h1.y)).xy;
  return g0.y * (g0.x * a + g1.x * b) + g1.y * (g0.x * c + g1.x * d);
}

void main() {
  float speed = length(velocityAt(vUv)) * uSpeedScale;
  float level = speed < 0.75 ? speed : 0.75 + 0.25 * tanh((speed - 0.75) * 4.0);
  vec3 ink = texture(uPalette, vec2(level, 0.5)).rgb;
  float alpha = level;
  if (uLight > 0.5) {
    float hollow = smoothstep(0.7, 1.6, speed);
    alpha = smoothstep(0.08, 0.5, level) * mix(0.85, 0.1, hollow);
  } else {
    float hot = 1.0 - exp(-max(speed - 0.75, 0.0) * 1.2);
    ink = mix(ink, min(ink * 1.8 + 0.06, vec3(1.0)), hot);
  }
  vec3 color = ink * alpha + uBackground.rgb * uBackground.a * (1.0 - alpha);
  float coverage = alpha + uBackground.a * (1.0 - alpha);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color += (grain - 0.5) / 255.0 * step(0.002, coverage);
  fragColor = vec4(clamp(color, vec3(0.0), vec3(coverage)), coverage);
}`;

// 後処理の pass（原本に無い。Task 9C の修正ラウンド 1）。表示の pass が描いた絵（uScene。乗算済みの alpha）を読み、
// 9 点のぼかしを光として足し（glow）、周辺を暗くし（vignette）、最後に WCAG の相対輝度の上限をかける。
const POST = `${HEADER}
uniform sampler2D uScene;
uniform vec2 uPixel;
uniform float uSpread;
uniform float uGlow;
uniform float uVignette;
uniform float uMaxLuminance;

vec3 toLinearRgb(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec4 sharp = texture(uScene, vUv);
  vec2 d = uPixel * uSpread;
  vec4 soft = sharp * 0.2;
  soft += (texture(uScene, vUv + vec2(d.x, 0.0)) + texture(uScene, vUv - vec2(d.x, 0.0))
    + texture(uScene, vUv + vec2(0.0, d.y)) + texture(uScene, vUv - vec2(0.0, d.y))) * 0.125;
  soft += (texture(uScene, vUv + d) + texture(uScene, vUv - d)
    + texture(uScene, vUv + vec2(d.x, -d.y)) + texture(uScene, vUv + vec2(-d.x, d.y))) * 0.075;
  vec4 color = sharp + soft * uGlow;
  float a = clamp(max(color.a, sharp.a), 0.0, 1.0);
  vec3 rgb = min(color.rgb, vec3(a));
  float edge = smoothstep(0.35, 0.95, length((vUv - 0.5) * vec2(1.25, 1.0)) * 1.25);
  rgb *= 1.0 - uVignette * edge;
  if (a > 0.0) {
    // a11y: 乗算済みを戻した色（画面に出る sRGB）の相対輝度に上限をかける。上に重ねる白い文字のコントラストを保つ
    vec3 lin = toLinearRgb(rgb / a);
    float luminance = dot(lin, vec3(0.2126, 0.7152, 0.0722));
    if (luminance > uMaxLuminance) lin *= uMaxLuminance / luminance;
    rgb = toSrgb(clamp(lin, 0.0, 1.0)) * a;
  }
  fragColor = vec4(rgb, a);
}`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const keepFor = (persistence: number, dt: number) => Math.pow(0.5, dt / (0.35 + persistence * persistence * 12));

const parseColor = (value: string): number[] | null => {
  const text = String(value || '').trim();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, digit => digit + digit) : hex[1];
    return [0, 2, 4].map(index => parseInt(full.slice(index, index + 2), 16) / 255);
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
  if (rgb) return [rgb[1], rgb[2], rgb[3]].map(channel => clamp(parseFloat(channel) / 255, 0, 1));
  return null;
};

const toLinear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4));

const buildPalette = (colors: string[]) => {
  const stops: number[][] = [];
  colors.forEach(color => {
    const parsed = parseColor(color);
    if (parsed) stops.push(parsed);
  });
  if (!stops.length) stops.push([1, 1, 1]);
  const values = stops.map(color => color.map(toLinear));
  const data = new Uint8Array(PALETTE_SIZE * 4);
  for (let index = 0; index < PALETTE_SIZE; index++) {
    const t = clamp((index / (PALETTE_SIZE - 1)) * values.length - 0.5, 0, values.length - 1);
    const from = Math.min(Math.floor(t), Math.max(values.length - 2, 0));
    const to = Math.min(from + 1, values.length - 1);
    const k = t - from;
    const eased = k * k * (3 - 2 * k);
    for (let channel = 0; channel < 3; channel++) {
      const value = values[from][channel] + (values[to][channel] - values[from][channel]) * eased;
      data[index * 4 + channel] = Math.round(clamp(value, 0, 1) * 255);
    }
    data[index * 4 + 3] = 255;
  }
  return data;
};

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error(gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
};

const link = (gl: WebGL2RenderingContext, fragmentSource: string): Program | null => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = vertex && fragment ? gl.createProgram() : null;
  if (!vertex || !fragment || !program) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Program['uniforms'] = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let index = 0; index < count; index++) {
    const info = gl.getActiveUniform(program, index);
    if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
};

const LiquidEther = ({
  colors = ['#5227FF', '#FF9FFC', '#B497CF'],
  intensity = 1,
  mouseForce = 20,
  cursorSize = 100,
  persistence = 0.75,
  viscosity = 0,
  resolution = 0.5,
  bounceEdges = false,
  clickBurst = true,
  autoDemo = true,
  autoSpeed = 0.5,
  autoIntensity = 2.2,
  autoResumeDelay = 1000,
  intro = true,
  lightMode = false,
  backgroundColor = 'transparent',
  maxDevicePixelRatio = 2,
  className = '',
  style,
  paused = false,
  onStatus,
  stirRef,
  maxLuminance = 1,
  vignette = 0.3,
  glow = 0.35
}: LiquidEtherProps) => {
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const glRef = useRef<WebGL2RenderingContext | null>(null);
  const [generation, setGeneration] = useState(0);
  const palette = Array.isArray(colors) ? colors : [colors];
  const background = backgroundColor === 'transparent' ? null : parseColor(backgroundColor);

  const settings: Settings = {
    colors: palette,
    paletteKey: palette.join(','),
    intensity: Math.max(0, intensity),
    force: Math.max(0, mouseForce),
    radius: clamp(cursorSize, 4, 600),
    persistence: clamp(persistence, 0, 1),
    viscosity: clamp(viscosity, 0, 1),
    resolution: clamp(resolution, 0.05, 1),
    walls: bounceEdges,
    clickBurst,
    autoDemo,
    // a11y: 突風が 1 秒に 3 回を超えない速さまでに丸める（timing.ts）
    autoSpeed: clampAutoSpeed(autoSpeed),
    autoIntensity: Math.max(0, autoIntensity),
    autoResumeDelay: Math.max(0, autoResumeDelay),
    intro,
    light: lightMode,
    background: background ? [...background, 1] : [0, 0, 0, 0],
    maxRatio: clamp(maxDevicePixelRatio, 0.5, 3),
    paused,
    maxLuminance: clamp(maxLuminance, 0, 1),
    vignette: clamp(vignette, 0, 1),
    glow: clamp(glow, 0, 1)
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    wakeRef.current?.();
  });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false
      // perf: powerPreference は既定（原本は high-performance）。飾りのために高性能の GPU を起こさない
    });
    // perf: 描けない端末は包みに知らせて静止画のままにする（原本は黙って return）
    const unsupported = () => onStatusRef.current?.('unsupported');
    if (!gl) return unsupported();
    glRef.current = gl;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return unsupported();

    const programs = {
      splat: link(gl, SPLAT),
      smooth: link(gl, SMOOTH),
      divergence: link(gl, DIVERGENCE),
      pressure: link(gl, PRESSURE),
      project: link(gl, PROJECT),
      advect: link(gl, ADVECT),
      display: link(gl, DISPLAY),
      post: link(gl, POST)
    } as Record<ProgramName, Program>;
    if (Object.values(programs).some(entry => !entry)) return unsupported();

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const vao = gl.createVertexArray();
    const size = { width: 1, height: 1 };
    const grid = { width: 0, height: 0 };
    const targets = {} as Record<TargetName, Target>;
    const pointer = {
      x: 0,
      y: 0,
      fromX: 0,
      fromY: 0,
      dx: 0,
      dy: 0,
      inside: false,
      ready: false,
      moved: false,
      last: 0
    };
    const auto = { phase: Math.random() * 100, x: 0, y: 0, ready: false, ramp: 0 };
    const opening = { active: settingsRef.current.intro && !reduced && generation === 0, time: 0 };
    const splats: Splat[] = [];
    const puffs: Splat[] = [];
    let energy = 1;
    let lastInput = -Infinity;
    let raf = 0;
    let last = 0;
    let visible = true;
    let pageVisible = document.visibilityState !== 'hidden';
    let lost = false;
    let paletteKey = '';

    const paletteTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, paletteTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const updatePalette = (s: Settings) => {
      if (s.paletteKey === paletteKey) return;
      paletteKey = s.paletteKey;
      gl.bindTexture(gl.TEXTURE_2D, paletteTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, PALETTE_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildPalette(s.colors));
    };

    const makeTarget = (width: number, height: number, channels: number): Target => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        channels === 2 ? gl.RG16F : gl.R16F,
        width,
        height,
        0,
        channels === 2 ? gl.RG : gl.RED,
        gl.HALF_FLOAT,
        null
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { texture, framebuffer };
    };

    // 後処理の pass のための描き先（RGBA8。canvas と同じ大きさ。大きさが変わったら作り直す）
    let scene: (Target & { width: number; height: number }) | null = null;
    const dropScene = () => {
      if (!scene) return;
      gl.deleteTexture(scene.texture);
      gl.deleteFramebuffer(scene.framebuffer);
      scene = null;
    };
    const sceneTarget = () => {
      if (scene && scene.width === canvas.width && scene.height === canvas.height) return scene;
      dropScene();
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      scene = { texture, framebuffer, width: canvas.width, height: canvas.height };
      return scene;
    };

    const dropTargets = () => {
      (Object.keys(targets) as TargetName[]).forEach(key => {
        gl.deleteTexture(targets[key].texture);
        gl.deleteFramebuffer(targets[key].framebuffer);
        delete targets[key];
      });
    };

    const resize = () => {
      const s = settingsRef.current;
      const rect = container.getBoundingClientRect();
      const cssWidth = Math.max(1, rect.width);
      const cssHeight = Math.max(1, rect.height);
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        s.maxRatio,
        Math.sqrt(PIXEL_BUDGET / (cssWidth * cssHeight))
      );
      const width = Math.max(1, Math.round(cssWidth * ratio));
      const height = Math.max(1, Math.round(cssHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      size.width = cssWidth;
      size.height = cssHeight;
      const base = s.resolution * 0.5;
      const scale = base * Math.min(1, Math.sqrt(MAX_CELLS / (cssWidth * cssHeight * base * base)));
      const gridWidth = clamp(Math.round(cssWidth * scale), 16, 1024);
      const gridHeight = clamp(Math.round(cssHeight * scale), 16, 1024);
      if (gridWidth === grid.width && gridHeight === grid.height) return;
      dropTargets();
      grid.width = gridWidth;
      grid.height = gridHeight;
      targets.velocity = makeTarget(gridWidth, gridHeight, 2);
      targets.velocityNext = makeTarget(gridWidth, gridHeight, 2);
      targets.divergence = makeTarget(gridWidth, gridHeight, 1);
      targets.pressure = makeTarget(gridWidth, gridHeight, 1);
      targets.pressureNext = makeTarget(gridWidth, gridHeight, 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };

    const swap = (a: TargetName, b: TargetName) => {
      const held = targets[a];
      targets[a] = targets[b];
      targets[b] = held;
    };

    const bindTexture = (unit: number, texture: WebGLTexture | null, location: WebGLUniformLocation | null) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(location, unit);
    };

    const run = (entry: Program, output: Target | null, bind: (uniforms: Program['uniforms']) => void) => {
      gl.useProgram(entry.program);
      gl.uniform2f(entry.uniforms.uTexel, 1 / grid.width, 1 / grid.height);
      bind(entry.uniforms);
      gl.bindFramebuffer(gl.FRAMEBUFFER, output ? output.framebuffer : null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const simulate = (s: Settings, dt: number) => {
      gl.viewport(0, 0, grid.width, grid.height);
      const walls = s.walls ? 1 : 0;
      splats.forEach(splat => {
        run(programs.splat, targets.velocityNext, u => {
          bindTexture(0, targets.velocity.texture, u.uVelocity);
          gl.uniform2f(u.uSize, size.width, size.height);
          gl.uniform4f(u.uSegment, splat.ax, splat.ay, splat.bx, splat.by);
          gl.uniform2f(u.uForce, splat.vx, splat.vy);
          gl.uniform1f(u.uRadius, splat.radius);
        });
        swap('velocity', 'velocityNext');
      });
      splats.length = 0;
      const passes = Math.ceil(s.viscosity * 4);
      for (let pass = 0; pass < passes; pass++) {
        run(programs.smooth, targets.velocityNext, u => {
          bindTexture(0, targets.velocity.texture, u.uVelocity);
          gl.uniform1f(u.uAmount, Math.min(1, s.viscosity * 4 - pass) * 0.9);
        });
        swap('velocity', 'velocityNext');
      }
      run(programs.divergence, targets.divergence, u => {
        bindTexture(0, targets.velocity.texture, u.uVelocity);
        gl.uniform1f(u.uWalls, walls);
      });
      for (let iteration = 0; iteration < PRESSURE_STEPS; iteration++) {
        run(programs.pressure, targets.pressureNext, u => {
          bindTexture(0, targets.pressure.texture, u.uPressure);
          bindTexture(1, targets.divergence.texture, u.uDivergence);
          gl.uniform1f(u.uWalls, walls);
        });
        swap('pressure', 'pressureNext');
      }
      run(programs.project, targets.velocityNext, u => {
        bindTexture(0, targets.pressure.texture, u.uPressure);
        bindTexture(1, targets.velocity.texture, u.uVelocity);
        gl.uniform1f(u.uWalls, walls);
      });
      swap('velocity', 'velocityNext');
      run(programs.advect, targets.velocityNext, u => {
        bindTexture(0, targets.velocity.texture, u.uVelocity);
        gl.uniform2f(u.uStep, dt / size.width, dt / size.height);
        gl.uniform1f(u.uKeep, keepFor(s.persistence, dt));
        gl.uniform1f(u.uWalls, walls);
      });
      swap('velocity', 'velocityNext');
    };

    const render = (s: Settings) => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      // 1 段目: 表示の pass を後処理の描き先に描く
      const target = sceneTarget();
      run(programs.display, target, u => {
        bindTexture(0, targets.velocity.texture, u.uVelocity);
        bindTexture(1, paletteTexture, u.uPalette);
        gl.uniform2f(u.uSimSize, grid.width, grid.height);
        gl.uniform1f(u.uSpeedScale, (1.25 * s.intensity) / (0.84 * Math.max(size.width, size.height)));
        gl.uniform1f(u.uLight, s.light ? 1 : 0);
        gl.uniform4f(u.uBackground, s.background[0], s.background[1], s.background[2], s.background[3]);
      });
      // 2 段目: 後処理の pass で画面に合成する（ぼかしの光・周辺減光・明るさの上限）
      run(programs.post, null, u => {
        bindTexture(0, target.texture, u.uScene);
        gl.uniform2f(u.uPixel, 1 / canvas.width, 1 / canvas.height);
        gl.uniform1f(u.uSpread, Math.max(1.5, canvas.width / 220));
        gl.uniform1f(u.uGlow, s.glow);
        gl.uniform1f(u.uVignette, s.vignette);
        gl.uniform1f(u.uMaxLuminance, s.maxLuminance);
      });
    };

    const wander = (t: number): Point => {
      const [x, y] = wanderOffset(t);
      return [(0.5 + 0.41 * x) * size.width, (0.5 + 0.41 * y) * size.height];
    };

    const sweep = (t: number): Point => {
      const k = clamp(t / 1.4, 0, 1);
      const eased = 1 - Math.pow(1 - k, 3);
      const angle = -0.6 + eased * 3.6;
      const reach = 0.08 + 0.3 * eased;
      return [
        (0.5 + Math.cos(angle) * reach * 1.1) * size.width,
        (0.5 + Math.sin(angle) * reach * (size.width / size.height) * 0.75) * size.height
      ];
    };

    const addStroke = (from: Point, to: Point, dt: number, scale: number, radius: number) => {
      splats.push({
        ax: from[0],
        ay: from[1],
        bx: to[0],
        by: to[1],
        vx: clamp(((to[0] - from[0]) / dt) * scale, -6000, 6000),
        vy: clamp(((to[1] - from[1]) / dt) * scale, -6000, 6000),
        radius
      });
    };

    const frame = (now: number) => {
      raf = 0;
      if (lost) return;
      const s = settingsRef.current;
      updatePalette(s);
      const dt = clamp((now - last) / 1000 || 0, 0, 1 / 30);
      last = Math.max(last, now);
      const pace = Math.min(1, dt * 60);
      const idle = now - lastInput > s.autoResumeDelay && !pointer.inside;

      if (opening.active && dt > 0) {
        const from = sweep(opening.time);
        opening.time += dt;
        const fade = Math.sin(Math.min(1, opening.time / 1.4) * Math.PI);
        addStroke(from, sweep(opening.time), dt, 0.2 * fade, s.radius);
        energy = 1;
        if (opening.time > 1.4) opening.active = false;
      } else if (s.autoDemo && !reduced && idle && dt > 0) {
        auto.ramp = Math.min(1, auto.ramp + dt / 0.8);
        auto.phase += dt * s.autoSpeed * AUTO_PHASE_RATE;
        const spot = wander(auto.phase);
        if (auto.ready) {
          const gust = gustAt(auto.phase);
          const scale = (s.force / 20) * 0.45 * s.autoIntensity * auto.ramp * auto.ramp * gust * pace;
          addStroke([auto.x, auto.y], spot, dt, scale, s.radius);
        }
        auto.x = spot[0];
        auto.y = spot[1];
        auto.ready = true;
        energy = 1;
      } else {
        auto.ramp = 0;
      }

      if (pointer.moved && dt > 0) {
        pointer.moved = false;
        const span = Math.max(now - pointer.last, 8) / 1000;
        addStroke([pointer.fromX, pointer.fromY], [pointer.x, pointer.y], span, (s.force / 20) * 0.15 * pace, s.radius);
        pointer.fromX = pointer.x;
        pointer.fromY = pointer.y;
        pointer.last = now;
        energy = 1;
      }

      const puff = puffs.shift();
      if (puff) splats.push(puff);

      gl.bindVertexArray(vao);
      gl.disable(gl.BLEND);
      if (dt > 0) simulate(s, dt);
      render(s);

      energy *= keepFor(s.persistence, dt);
      const busy = opening.active || (s.autoDemo && !reduced) || energy > 0.002 || puffs.length > 0 || pointer.moved;
      // a11y: 一時停止の間は次の rAF を頼まない
      if (busy && visible && pageVisible && !s.paused) raf = requestAnimationFrame(frame);
    };

    const wake = () => {
      if (raf || lost || !visible || !pageVisible || settingsRef.current.paused) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    wakeRef.current = () => {
      // a11y: 止めたときは頼んである rAF も取り消す
      if (settingsRef.current.paused && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      resize();
      render(settingsRef.current);
      wake();
    };

    const locate = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: rect.bottom - event.clientY,
        inside:
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      const spot = locate(event);
      pointer.inside = spot.inside;
      if (!spot.inside) {
        pointer.ready = false;
        return;
      }
      lastInput = performance.now();
      opening.active = false;
      if (!pointer.ready) {
        pointer.fromX = spot.x;
        pointer.fromY = spot.y;
        pointer.x = spot.x;
        pointer.y = spot.y;
        pointer.last = lastInput;
        pointer.ready = true;
      }
      const travelX = spot.x - pointer.x;
      const travelY = spot.y - pointer.y;
      if (Math.hypot(travelX, travelY) > 0.5) {
        pointer.dx = pointer.dx * 0.7 + travelX * 0.3;
        pointer.dy = pointer.dy * 0.7 + travelY * 0.3;
      }
      pointer.x = spot.x;
      pointer.y = spot.y;
      pointer.moved = true;
      wake();
    };

    const onPointerDown = (event: PointerEvent) => {
      const s = settingsRef.current;
      const spot = locate(event);
      if (!spot.inside) return;
      lastInput = performance.now();
      if (!s.clickBurst || reduced) return;
      const angle =
        Math.hypot(pointer.dx, pointer.dy) > 1 ? Math.atan2(pointer.dy, pointer.dx) : Math.random() * Math.PI * 2;
      const dirX = Math.cos(angle);
      const dirY = Math.sin(angle);
      const reach = s.radius * 0.5;
      const push = 1400 * (s.force / 20);
      puffs.push({
        ax: spot.x - dirX * reach,
        ay: spot.y - dirY * reach,
        bx: spot.x + dirX * reach,
        by: spot.y + dirY * reach,
        vx: dirX * push,
        vy: dirY * push,
        radius: s.radius * 0.9
      });
      if (puffs.length > 4) puffs.shift();
      energy = 1;
      wake();
    };

    // a11y: キーボードのフォーカスでもかき混ぜる（hover と同じ反応）。押したときの一吹き（onPointerDown）と同じ形の puff を、指定の点から上向きに入れる
    if (stirRef) {
      stirRef.current = (clientX: number, clientY: number) => {
        const s = settingsRef.current;
        const rect = container.getBoundingClientRect();
        const x = clamp(clientX - rect.left, 0, rect.width);
        const y = clamp(rect.bottom - clientY, 0, rect.height);
        const angle = Math.random() * Math.PI * 2;
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);
        const reach = s.radius * 0.5;
        const push = 1400 * (s.force / 20);
        puffs.push({
          ax: x - dirX * reach,
          ay: y - dirY * reach,
          bx: x + dirX * reach,
          by: y + dirY * reach,
          vx: dirX * push,
          vy: dirY * push,
          radius: s.radius * 0.9
        });
        if (puffs.length > 4) puffs.shift();
        energy = 1;
        wake();
      };
    }

    const onLeave = () => {
      pointer.inside = false;
      pointer.ready = false;
    };

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') onLeave();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);

    const onLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onRestored = () => setGeneration(value => value + 1);
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    const resizeObserver = new ResizeObserver(() => {
      resize();
      render(settingsRef.current);
      wake();
    });
    resizeObserver.observe(container);

    const intersection = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      wake();
    });
    intersection.observe(container);

    const onVisibility = () => {
      pageVisible = document.visibilityState !== 'hidden';
      wake();
    };
    document.addEventListener('visibilitychange', onVisibility);

    resize();
    // perf: 最初の 1 枚を描いてから知らせる（包みが静止画と入れ替える）
    render(settingsRef.current);
    onStatusRef.current?.('ready');
    wake();

    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      if (stirRef) stirRef.current = null;
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (!gl.isContextLost()) {
        dropTargets();
        dropScene();
        gl.deleteTexture(paletteTexture);
        gl.deleteVertexArray(vao);
        Object.values(programs).forEach(entry => gl.deleteProgram(entry.program));
      }
    };
  }, [generation]);

  // perf: 外す（unmount）ときだけ文脈を手放す。上の効果の後始末（資源の削除）の後に走る（宣言の順）。
  // generation が変わったとき（文脈の作り直し）はこの効果は走らない。ClientRouter の行き来で文脈が積もると、
  // Chrome が古い順に落とし、常駐の工房の舞台（atelier）が消えるため。
  useEffect(
    () => () => {
      const gl = glRef.current;
      glRef.current = null;
      if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
    []
  );

  return (
    <div ref={containerRef} className={`relative h-full w-full overflow-hidden ${className}`.trim()} style={style}>
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" aria-hidden="true" />
    </div>
  );
};

export default LiquidEther;
