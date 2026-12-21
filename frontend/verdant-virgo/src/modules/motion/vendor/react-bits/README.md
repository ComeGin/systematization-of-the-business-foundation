# React Bits の原本

`src/modules/motion/vendor/react-bits/<Name>/` は React Bits（https://reactbits.dev）の部品を、shadcn CLI（`@react-bits/<Name>-TS-TW`。`components.json` の `registries`）で取り込んだ原本。
ページとレイアウトは原本を直接 import しない。`motion/index.ts` の `.astro` の包み（`motion/sections/react-bits/`）だけを使い、包みが `islands/<Name>Island.tsx` を水和する（`frontend/verdant-virgo/AGENTS.md`・`05-motion-spec.md`）。

- 冒頭に出典の URL・取り込み日・ライセンスを書く。こちらの変更には `// a11y:`・`// perf:`・`// token:` の印を付ける（計画書 P-10）。
- shadcn CLI は `src/components/` に書くので、取り込んだら `<Name>/<Name>.tsx` へ移し、`src/components/` には `ui/` だけを残す。取り込みのたびに `package.json`・`pnpm-lock.yaml`・`components.json`・`src/styles/global.css`・`src/lib/utils.ts` が変わっていないことを確かめる（2026-12-17 の 7 部品では、どれも 1 バイトも変わらなかった）。
- CLI が依存を `pnpm add` しようとするとき（範囲は満たしているのに版を書き換える場合など）は、レジストリの JSON（`https://reactbits.dev/r/<Name>-TS-TW.json`）から同じ内容を写す（BlurText）。pnpm の設定（`minimumReleaseAge` など）は緩めない。
- 色は palette のトークンだけ（`--tone-*`・`--color-*`）。文字・面・罫線の色を透明度で薄めない。

## ライセンス

React Bits は **MIT + Commons Clause**（https://github.com/DavidHDev/react-bits の LICENSE.md。2026-12-17 に確かめた）。アプリ・サイトの中で使う・手を入れるのは許される。部品そのものを売る・部品集として配り直すことは許されない。このサイトは部品を使うだけなので、条件の内側。レジストリの JSON にはライセンスの項目が無いので、取り込むたびに LICENSE.md を見る。

MIT の条件（著作権表示と許諾文を写しに含める）のため、上流の LICENSE.md をこのフォルダの [`LICENSE.md`](./LICENSE.md) にそのまま写した（2026-12-17。`https://raw.githubusercontent.com/DavidHDev/react-bits/main/LICENSE.md` から取得。Copyright (c) 2026 David Haz）。このフォルダの原本（2026-10-18 に取り込んだ GooeyNav・MetaBalls・StatusMark も含む。MorphSlider は 2026-12-20 に使わなくなり、フォルダごと消した）は、冒頭の出典の次の行からこの LICENSE.md を指す。上流の LICENSE.md が変わったら写し直す。

## 取り込んだ原本

| ディレクトリ    | 取り込み日 | 依存（新しく足したもの）                                 | 包み（island）      | 置く場面（§10）                   | こちらの主な変更                                                                                                                                                                                                          |
| --------------- | ---------- | -------------------------------------------------------- | ------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GooeyNav`      | 2026-10-18 | なし                                                     | GooeyNavIsland      | NAV（ヘッダー）                   | 各ファイルの冒頭                                                                                                                                                                                                          |
| `MetaBalls`     | 2026-10-18 | なし（素の WebGL2。ogl は 2026-12-20 に依存ごと消した） | BlobsIsland         | CTA の地                          | 各ファイルの冒頭                                                                                                                                                                                                          |
| `StatusMark`    | 2026-10-18 | なし                                                     | SendStatusMark      | 送信の状態                        | 各ファイルの冒頭                                                                                                                                                                                                          |
| `ScrollStack`   | 2026-12-17 | なし（約 400 行）                                        | ScrollStackIsland   | TRUST（約束のカード）             | 動きを減らす設定では重ねるだけ（縮めない）。黒い影の重ねを外す。面・文字・罫線を `--tone-*` に。`role="list"`／`listitem`。原本の滑らかなスクロール（smoothScroll）は既定で切る（ページのスクロールを乗っ取らない）。止まる位置から画面の下までにカードが収まらない低い画面（max-height: 32rem・400% の拡大）では重ねずに縦に並べる（1.4.10）。2026-12-18（Task 10C）: 箱の最小の高さ（`min-h-80`）を外し、中身の高さに合わせる                                           |
| `SpotlightCard` | 2026-12-17 | なし（約 360 行）                                        | SpotlightCardIsland | TRUST・CONV（料金・実績のカード） | 光の色・面・罫線を `--tone-*` に。中の要素にキーボードのフォーカスが来たら、hover と同じく光を出す（動きを減らす設定では中央に静かに）                                                                                    |
| `Magnet`        | 2026-12-17 | なし（約 330 行）                                        | MagnetIsland        | CONV（主 CTA）                    | 動きを減らす設定・タッチでは寄せない。`:focus-visible` で少し持ち上げる（hover と同じ「寄る」反応をキーボードにも）                                                                                                       |
| `ClickSpark`    | 2026-12-17 | なし（約 490 行）                                        | ClickSparkIsland    | CONV（CTA の手応え）              | 原本のまま。火花の canvas は原本で aria-hidden。包みが段階のリンクの色を渡し、動きを減らす設定では出さない                                                                                                                |
| `BlurText`      | 2026-12-17 | motion（既存。CLI は版を書き換えるので JSON から写した） | BlurTextIsland      | HERO・CONTENT（見出し）           | 語はサーバーで `splitWords` が分けて渡す（日本語の区切りと水和のずれを防ぐ）。読み込んだときから画面にある見出しは動かさない（最初の HTML の見出しを消さない）。画面の外から入る見出しだけが浮かぶ。読み上げは元の文 1 回（見出しの aria-label。原本の sr-only の写しは外し、HTML の文字も 1 回） |
| `TiltedCard`    | 2026-12-18 | なし（約 690 行）                                        | TiltedCardIsland    | FEATURE・TRUST（3D のカード・ピンのカード） | 根・本体に属性を渡せるようにした（`rootAttributes`・`bodyAttributes`）。動きを減らす設定では傾けない（perspective も外す）。キーボードのフォーカス（`:has(:focus-visible)`）では傾けずに浮かせる（hover と同じ「浮く」反応）。光沢・ツールチップ・裏返し・ジャイロは使わない。止まったら rAF を止める（原本のまま） |
| `BorderGlow`    | 2026-12-18 | （2026-12-20 に消した） | — | — | **2026-12-20 に消した**（最終レビューの直し 22。台帳 269）。使っていた GlowGrid を使うページが無くなったので、写した式（`border-glow.ts`）ごと消した。また使うときはレジストリから写し直す |
| `StarBorder`    | 2026-12-18 | なし（約 660 行）                                        | StarBorderIsland・StarOnce（素の script。2026-12-19 から） | CONV（相談の案内の縁）・トップの 04 の CTA の帯（StarOnce。画面に入ったら 1 周〈約 3.2 秒〉だけ回って止まる。5 秒未満なので一時停止は付けない。2026-12-18 19:25 の Step 4c） | `paused` を足した（一時停止・止める手段の水和の前・指で押している間は、最後の 1 枚で止める）。きらめきの周期は 1 秒に 3 回まで（2.3.1）。canvas は aria-hidden。一時停止は CtaGlow の MotionPauseFor のまま |
| `DepthText`     | 2026-12-18 | なし（原本約 430 行 → DOM の関数約 175 行）              | なし（DepthText.astro の script） | HERO・FOUND（h1・404 の数字）     | 文字はサーバーの HTML に 1 回だけ。押し出しの層はその写しで aria-hidden、層の文字は CSS の `attr()` で描く（読み上げ・検索に 2 回出さない）。自分で回り続けない（autoOrbit・float を使わない）。層の色はパレットの階調（手前の文字との差 4.5:1 以上） |
| `LogoLoop`      | 2026-12-17 | なし（約 1,350 行）                                      | LogoLoopIsland      | TRUST（道具の流れ）               | 止まっているとき（動きを減らす設定・水和の前・JavaScript なし・一時停止）は、包みが折り返す一覧を描く（帯は overflow を隠すので、止まったままでは一部の項目しか見えない）。文字の項目（ロゴの画像は使わない）。MotionPause を付ける。原本の a11y（写しは aria-hidden・フォーカスで止まる・動きを減らす設定で止まる）はそのまま                                               |
| `LiquidEther`   | 2026-12-18 | なし（約 920 行。react だけ。素の WebGL2）               | LiquidEtherIsland   | CONV（締めの CTA バナーの装飾）   | `paused`（一時停止で rAF を止める）・`onStatus`（描けない端末を包みに知らせて静止画のまま。原本は黙って何も描かない）・`stirRef`（フォーカスでも hover と同じくかき混ぜる）を足した。自動の流れの速さを `timing.ts` の上限で丸め、突風の脈を 1 秒に 3 回以下に（単体テスト）。色はパレットの変数。押したときの一吹き（clickBurst）は使わない |
| `CometDial`     | 2026-12-20 | なし（原本は motion を使う。CLI は版を書き換えるので JSON から写し、式だけ約 70 行） | なし（素の script。motion の CometRing・editorial の client/loop-orbit.ts） | CONTENT（トップの 06 の輪） | 尾を引く光の式（`pointAt`・`arcPath`・`cometSegments`）だけを残した。原本の速さで伸び縮みする尾は時間で動く rAF が要るので、長さを決め打ちにした（スクロールを止めれば光も止まる）。尾の色は透明度でなくパレットの段（navy.400→100）。ダイヤル・ドラッグの操作は外した。2026-12-20 の最終レビュー（直し 14）で、透明度を使わない段の色の K 本の弧は玉が連なって見えたので、尾の描画は `techniques/comet-ring` の `cometTail`（先へ細る面を 3 枚重ねる）に替えた（`cometSegments` は原本の式の写しとして残し、描画には使わない） |
| `Stepper`       | 2026-12-20 | なし（原本は @hugeicons を使う。CLI が依存を足すので JSON から写し、印の置き方だけ約 30 行） | なし（素の script。editorial の client/loop-orbit.ts） | CONTENT（トップの 06 の段の一覧） | 今の段の下へ滑る印（glider）の置き方（`placeGlider`）だけを残した。時間と緩急はトークン（`--motion-duration-large`・`--motion-ease-emphasized`）。動きを減らす設定では印を出さない。ボタン・アイコンは外した（段の一覧は <ol> の文字のまま） |

2026-12-17 の部品と 2026-12-18 の部品は WebGL を使わない（ClickSpark・StarBorder は 2D の canvas。TiltedCard・DepthText は CSS。BorderGlow も CSS だったが 2026-12-20 に消した）。ページの WebGL の文脈は増やさない。
例外は LiquidEther（2026-12-18 の Task 9C。WebGL2 を 1 つ）で、MotionBlobs（MetaBalls）と同じ枠に置き、どちらか 1 つにする（下の「20 組の技法の網羅」の WebGL の表）。
FuzzyText（2026-12-17 に取り込み、404 の見出しに使った）は 2026-12-18 の Task 9B で DepthText に替え、ほかで使う予定が無いので消した。

## 以前の見せ物からの置き換え（2026-12-18 の Task 9B）

2026-10-19 に別の部品集から写して使っていた見せ物を、ユーザーの依頼（2026-12-17）ですべて React Bits の部品か自作のコードに替えた（その部品集はもう使わない。`components.json` の registry も外した）。
Props・見出しの段・文言・リンクは変えていない。立体（3D）と、意味を持たない装飾の層は aria-hidden に保つ。

「使っている動きの技法」の番号は、2026-12-18 のユーザーの依頼（00:17）の 20 の技法: 1 トゥイーニング／スローイン・スローアウト、2 キーフレーム／ポーズ・トゥ・ポーズ、3 コマ打ち／ホールドキーフレーム、4 マット／ワイプ、5 モーションパス／オートオリエント、6 コンポジット／ポストプロセッシング、7 スクラブ、8 シーントランジション、9 タイムライン制御／プロシージャル、10 モーフィング／シェイプトゥイーン、11 トリムパス／ライトオン、12 パスに沿った自動方向、13 ポーズ間補間／トラッキングショット、14 減衰振動／スクワッシュ＆ストレッチ／フォロースルー、15 キネティック・タイポグラフィ／スタッガリング、16 ベイク／ステートマシン、17 スケルタル／リギング／メッシュ変形／ブレンドステート、18 フレームバイフレーム／スプライト、19 リアルタイムレンダリング／シェーダー、20 GPGPU／レンダーパイプライン。ほかの技法の網羅は Task 9C（下の「20 組の技法の網羅」）。

| いまの包み（section） | 以前の見せ方 | 置き換え（React Bits など） | 理由 | WebGL | 使っている動きの技法 |
| --- | --- | --- | --- | --- | --- |
| `Tilt3d`（card3d） | 3D Card Effect（CSS の傾き） | **TiltedCard**（CSS 3D） | 同じ CSS 3D で、ポインターへのばねの追従・浮き上がる中の層（`[data-tilt-lift]`）・影がある。止まると rAF を止める。キーボードのフォーカスでは傾けずに浮かせる | なし | 1（ばねの緩急）・13（ポインターの位置の間を補間して追う）・14（ばねの減衰・行き過ぎて戻る）・16（休み／追従／フォーカスの状態）・9（式で毎フレーム決める） |
| `Pin3d`（pin3d） | 3D Animated Pin（CSS） | **TiltedCard**（中のカード）＋ピンの自作の層（CSS のまま） | 倒れてピンが立つ見せ方は自作の CSS に残し、カードだけをポインターに傾ける（揺れを小さく 4 度） | なし | 1・2（倒れる前後の 2 つのポーズを CSS の transition で補間）・13・14・16 |
| `GlowGrid`（feature。**2026-12-20 に消した**。使うページが無くなった） | Glowing Effect（JS で縁の光を回す） | **BorderGlow** の式（縁との近さ・角度・円錐の mask） | 光の円錐がポインターの向きを向き、縁に近いほど強く光る。カードの HTML を変えずに CSS 変数だけで描ける。動きを減らす設定の分岐を足した | なし | 4（円錐の mask で縁を切り抜く）・6（輪の層と外の光の層を重ねる）・13・16（円錐がポインターの向きを向くのは 12〈道に沿った向き〉には数えない。2026-12-18 の修正ラウンド 2） |
| `CtaGlow`（cta） | 光の縁（CSS の @property で回す）と粒 | **StarBorder**（2D の canvas） | 縁を星が回り、尾を引いてきらめく。`paused` を足し、今の MotionPauseFor（一時停止のボタン）をそのまま使う | なし（2D の canvas） | 5（星が角の丸い縁のパスに沿って進む。星の頭は回らない。2026-12-18 の修正ラウンド 1 で 12 を外した）・11（尾が伸びて消える）・9（時間の式）・18（毎フレーム描き直す）・6（尾と光の重ね） |
| `ToolMarquee`（marquee3d） | 3D Marquee（CSS の animation の 3 本の流れ） | **LogoLoop**（Task 9 で採用済み）の 3 本を CSS 3D の傾いた面に載せる | 傾いた面に沿って流れる（向きは左・右・左）。止まると rAF も止まる。一時停止のボタン・前のページで止めた状態・hover と指で押す間の停止は今のまま | なし | 5（傾いた面の上を、面に沿う直線のパスで流れる）・1（止まる・動き出すときの速さの緩急）・9 |
| `HeroHeading`（hero）・404 の数字 | Text Generate Effect をまねたにじみ（CSS）／ FuzzyText（React Bits。2D の canvas） | **DepthText**（CSS 3D の押し出し） | h1 の文字はサーバーで出し、最初の描画から見える（LCP・検索）。押し出しの層は aria-hidden で、読み上げは 1 回。入りで奥へ伸び、ポインターへ少し傾く。5 秒を超えて動かない | なし | 15（層が奥へずれて重なる文字の立体）・1（入りの伸びの緩急 ease-out の 3 乗）・13・2（基準の傾き→ポインターの傾き） |
| `GlobeOsaka`（globe3d） | Globe（GitHub Globe。React Three Fiber の包み） | **自作の `lib/globe/Globe.ts`**（素の three ＋ three-globe〈MIT〉） | 所在地（大阪）の意味と 3D の地球儀を保ち、包みのコードをやめた。ソフトウェア描画の端末では three を読まない（`atelier/lib/gpu.ts`） | **あり**（本文の WebGL の 1 つ。1 ページは舞台 1 ＋ GooeyNav 1 ＋ 本文 1 つまで。下の「1 ページの WebGL の文脈」） | 19（WebGL のリアルタイム描画・大気のシェーダー）・9（正面を軸に振れる式）・11（輪が広がって消える）・1 |
| NAV | GooeyNav（React Bits） | 替えない | 3D の部品で合うものが無い | **あり**（WebGL2 を 1 つ。2026-12-18 の修正ラウンド 1 で訂正。下の WebGL の表の注） | 10（粘る玉の形が移る）・14 |

1 ページの WebGL の文脈（アトリエの舞台を含む）は、置き換えの前と後で変わらない: `/` は舞台＋MetaBalls、`/services/` は舞台＋地球儀、サービス詳細は舞台だけ（業務提携の MorphGallery は 2026-12-20 に WebGL をやめ、横に拭き取る CSS の切り替えにした）、ほかのページは舞台＋MotionBlobs。どれも本文の WebGL は 1 つで、1 ページの上限（舞台 1 ＋ GooeyNav 1 ＋ 本文 1 つまで。2026-12-18 の裁定）に収まる。

## 20 組の技法の網羅（2026-12-18 の Task 9C）

2026-12-18（00:17）のユーザーの依頼「20 組の動きの技法を、React Bits の部品で、3D で仕上げて網羅する」の**正本の対応表**。設計書 §10 から指す。
どの技法も、下の「受け持つ部品」のどれかで動いている（既存の部品は、コードを読んで確かめたものだけを書いた）。
**ページへの置き場所は Task 10〜14 が「置く場面」の列に従って決める**（Task 9C は部品と包みだけ。文言は変えていない）。

React Bits で足りない技法だけを自作した（`motion/techniques/<名前>/`。Aceternity は使わない）。

- **LiquidEther**（React Bits。`vendor/react-bits/LiquidEther/`・`sections/react-bits/LiquidEther.astro`）: 19・20・6（後処理の pass）。
  置き方は 2 つ: 暗い箱（`variant="stage"`。既定）と、CTA バナーの装飾（`variant="decoration"`。CTABanner の `slot="decoration"` に置き、aside 全体に広がる。
  上に重なる白い文字が 4.5:1 を保つよう、暗い帯の色と後処理の明るさの上限〈相対輝度 0.16。白と約 5.0:1（4.5 以上）〉をかける）。外すときに文脈を手放す。
- **SpriteSheet**（自作。`techniques/sprite-sheet/`）: 18・3・16・14・2。アトリエの `thanks_tea` を Blender で焼いた 24 枚の絵（`tools/render-frames.py`。atelier.blend は読むだけ）と、小さな状態機械（`machine.ts`）。外の素材は使わない。
- **TrimPath**（自作。`techniques/trim-path/`）: 11・7。設計書 §10 の「仕組みのループの図（自作。スクロールで輪が閉じる）」。SVG の `pathLength=1` の線を `stroke-dashoffset` で描く。

2026-12-18 の修正ラウンド 1 で、表が実際より強く書いていた行（4・5・6・8・12）を、本当に満たす小さな部品で埋めた（自作。`motion/techniques/`）。
入ると 1 回だけ動いて止まり（5 秒以内。一時停止のボタンは要らない）、最初の HTML・JS なし・動きを減らす設定では終わった形のまま（中身はすべて見える）。
状態と時間の正本は `techniques/play-once/machine.ts`（単体テストあり）。読み込んだときに画面の下にあるものだけを入る前の形にする（TrimPath と同じ armOnLoad）。

- **MotionPath**（`techniques/motion-path/`）: 12・5（と 1）。紙飛行機が `offset-path` ＋ `offset-rotate: auto` で道に沿って飛び、進む向きへ機首を向ける。
- **Wipe**（`techniques/wipe/`）: 4。章の頭や絵を `clip-path: inset()` で拭い出す。隠している間に中へフォーカスが入ると、すぐ全部見せる。
- **MatchCut**（`techniques/match-cut/`）: 8。前の場面（上から見た茶碗）の縁と、次の場面（仕組みの輪。TrimPath と同じ形）を同じ円にそろえて切り替える。

前の版から外した書き方: 「StarBorder の星の頭が進む向きを向く」（星の頭は回らない）、「TrimPath の dash の隙間が matte」（線の描き方で、matte ではない）、
「アトリエの ACESFilmicToneMapping が後処理」（色の写し方で、別の描き先を通す pass ではない）。

| # | 技法 | 受け持つ部品とコードの場所（★ は Task 9C、☆ は修正ラウンド 1 で足したもの。場所は `src/modules/` からの file:line。2026-12-18 時点） | 置く場面（§7 の段階／§10 の分類） | WebGL | 動きを減らす設定での見え方 |
| --- | --- | --- | --- | --- | --- |
| 1 | トゥイーニング／スローイン・スローアウト | TiltedCard（ばねの緩急。`motion/vendor/react-bits/TiltedCard/TiltedCard.tsx:136`）・DepthText（入りの伸び。ease-out の 3 乗。`motion/vendor/react-bits/DepthText/depth-text.ts:114`）・アトリエのカメラ（flyTo の `ease()`。`atelier/lib/scene.ts:375`）と歩き（加速・減速。`atelier/lib/walk.ts:23`）・☆MotionPath（slow-in・slow-out の cubic-bezier。`motion/techniques/motion-path/MotionPath.astro:117`） | FEATURE・TRUST（`morning`）・HERO（`night`）・全ページのアトリエの層 | アトリエだけ | TiltedCard は傾けない。DepthText は静止の押し出し。アトリエは場所の静止画（§6.6）。MotionPath は終点の紙飛行機 |
| 2 | キーフレーム／ポーズ・トゥ・ポーズ | ★SpriteSheet（Blender でキーを打ち、ベジェで補った 24 コマ。`motion/techniques/sprite-sheet/tools/render-frames.py:26`・`frames.json`）・Pin3d（倒れる前後の 2 つのポーズ）・アトリエのカメラ（`cam_*` の姿勢の間を flyTo。`atelier/lib/scene.ts:491`） | CONV（`/contact/thanks/`。`day`）・FEATURE（`morning`）・アトリエ | アトリエだけ | SpriteSheet は 0 枚目の絵。Pin3d は倒れた形。アトリエは静止画 |
| 3 | コマ打ち（リミテッド）／ホールドキーフレーム | ★SpriteSheet（1 秒に 12 枚。24 コマの 2 コマ打ち〈`motion/techniques/sprite-sheet/machine.ts:17`〉、CSS の `steps()`〈`SpriteSheet.astro:73`〉。振り向いた絵で止まる hold〈`machine.ts:34` の表の peek〉） | CONV（`/contact/thanks/`。`day`） | なし | 0 枚目の絵のまま |
| 4 | マット／ワイプ | ☆Wipe（章の頭を `clip-path: inset()` で左から拭い出す。`motion/techniques/wipe/Wipe.astro:33`・`:36`）（2026-12-20 に BorderGlow・GlowGrid を消したので、今はこの 1 つだけが受け持つ） | 章の頭（§8） | なし | Wipe は全部見える形（clip なし） |
| 5 | モーションパス／オートオリエント | ☆MotionPath（紙飛行機が SVG の道と同じ `offset-path` を進む。`motion/techniques/motion-path/MotionPath.astro:80`・`:117`）・アトリエのカメラ（レールに沿って歩く。`atelier/lib/camera-path.ts:34` の `planCameraPath`）・StarBorder（星が角の丸い縁の道を進む）・ToolMarquee（傾いた面に沿う流れ） | CONTENT（相談から導入までの道。`morning`）・アトリエ（全ページの移動）・CONV・TRUST | アトリエだけ | MotionPath は終点の紙飛行機。アトリエは静止画。StarBorder・ToolMarquee は止まる |
| 6 | コンポジット／ポストプロセッシング | ★LiquidEther の後処理の pass（☆。表示の pass を RGBA8 の描き先に描いてから〈`motion/vendor/react-bits/LiquidEther/LiquidEther.tsx:592`・`:724`〉、9 点のぼかしの光・周辺減光・明るさの上限をかけて画面に合成する〈`POST` の shader `:293`、合成 `:733`〉）・StarBorder（尾と光の層の重ね。`motion/vendor/react-bits/StarBorder/StarBorder.tsx:424`） | CONV（締めの CTA バナーの装飾） | LiquidEther はあり | LiquidEther は静止画（同じ暗い帯の放射のぼかし）。アトリエの `ACESFilmicToneMapping`（`atelier/lib/scene.ts:215`）は色の写し方で、後処理には数えない |
| 7 | スクラブ | StoryChapter（ScrollTrigger の `scrub: true`。`story/client/chapter.ts:136`）・ScrollStack（`motion/vendor/react-bits/ScrollStack/ScrollStack.tsx:244`）・★TrimPath（輪の描き具合がスクロールの位置で決まる。`motion/techniques/trim-path/trim-path.ts:27`・`TrimPath.astro:77`） | 全ページの章の頭（§8）・TRUST・CONTENT（「仕組み」。`morning`） | なし | 章は pin しない・見出しは最初から見える。ScrollStack は縮めない。TrimPath は描き終えた輪 |
| 8 | シーントランジション（クロスディゾルブ／マッチカット） | ☆MatchCut（茶碗の縁と仕組みの輪を同じ円〈中心 120・半径 92〉にそろえて、0.7 秒保ってから 0.18 秒の溶かし 1 回で切り替える。`motion/techniques/match-cut/MatchCut.astro:37`・`:119`、時間は `motion/techniques/play-once/machine.ts:29`）・クロスディゾルブは ClientRouter の View Transitions（`page-transition/components/router.css:31`） | CONV（`/contact/thanks/` のお茶から CONTENT の「仕組み」へ）・全ページの移動（§6） | なし | MatchCut は次の場面（輪）のまま。移動は中身を 0.2 秒以下で溶かして替える（§6.6） |
| 9 | タイムライン制御／プロシージャル | StoryChapter（語ごとのずれを進み具合の式で決める。`story/client/chapter.ts:108`）・GlobeOsaka（正面を軸に振れる式。`motion/lib/globe/Globe.ts:176`）・★LiquidEther（さまよう点 wander・突風 gust の式。`motion/vendor/react-bits/LiquidEther/timing.ts:45`・`:30`。☆wander は `LiquidEther.tsx:744` でこの式を呼ぶ） | 章の頭・`/services/` の地球儀（`dawn`）・CONV | 地球儀・LiquidEther はあり | それぞれの静止の形 |
| 10 | モーフィング／シェイプトゥイーン | GooeyNav（粘る玉の形。`motion/vendor/react-bits/GooeyNav/GooeyNav.tsx:241`）・MetaBalls（MotionBlobs）（MorphSlider の溶ける遷移は 2026-12-20 に外した。MorphGallery は clip-path の拭き取りで WebGL なし） | NAV・CONV | GooeyNav・MetaBalls はあり | 静止の形（MotionBlobs は静止の SVG） |
| 11 | トリムパス／ライトオン | ★TrimPath（`pathLength=1` の線を `stroke-dashoffset` で描き、越えた節を灯す。`motion/techniques/trim-path/TrimPath.astro:77`）・StarBorder（尾が伸びて消える。`StarBorder.tsx:424`） | CONTENT（トップの「仕組み」。`morning`）・CONV | なし | TrimPath は描き終えた輪と灯った節 |
| 12 | パスに沿った自動方向（オートオリエント） | ☆MotionPath（`offset-rotate: auto` で、道の接線の向きへ機首を向け続ける。`motion/techniques/motion-path/MotionPath.astro:80`。e2e が 2 か所で機首と接線の向きの一致〈12 度以内〉と、向きが変わること〈20 度より大〉を測る）・アトリエのカメラ（歩く間、進む向きの先を見る。`atelier/lib/camera-path.ts:78`）。参考: 消した BorderGlow の光の円錐はポインターの向きを向くだけで、道に沿った向きではないので数えていなかった | CONTENT（相談から導入までの道）・アトリエ | アトリエだけ | MotionPath は終点で終点の向き。アトリエは静止画 |
| 13 | ポーズ間補間／トラッキングショット | アトリエのカメラ（位置の `lerpVectors`・向きの `slerpQuaternions` でレールを追い、ページの間を切らずに歩いてつなぐ追いの撮影。`atelier/lib/scene.ts:491`・`:492`）・TiltedCard（ポインターの位置を補間して追う。`TiltedCard.tsx:136`） | アトリエ（全ページの移動）・FEATURE・TRUST | アトリエだけ | アトリエは静止画。TiltedCard は傾けない |
| 14 | 減衰振動／スクワッシュ＆ストレッチ／フォロースルー | ★SpriteSheet（跳ねの頭で潰れ〈縦 0.8〉、空中で伸び、着地の揺れが減衰する。`motion/techniques/sprite-sheet/tools/render-frames.py:26`・`frames.json`）・TiltedCard（ばねの行き過ぎと戻り。`TiltedCard.tsx:136`）・GooeyNav | CONV（`/contact/thanks/`）・FEATURE・NAV | GooeyNav はあり | SpriteSheet は 0 枚目の絵。TiltedCard は傾けない |
| 15 | キネティック・タイポグラフィ／スタッガリング | BlurText（語ごとのずれ。`motion/vendor/react-bits/BlurText/BlurText.tsx:204`）・StoryChapter（語ごと 0.05 秒ずれる。`story/client/chapter.ts:43`）・DepthText（層が奥へずれて重なる。`depth-text.ts:42`） | HERO・章の頭・FOUND（404） | なし | 見出しは最初から全部見える。DepthText は静止の押し出し |
| 16 | ベイク／ステートマシン（.lottie） | ★SpriteSheet（Blender で焼いたキーフレームの値 `frames.json` ＋ 状態機械 `motion/techniques/sprite-sheet/machine.ts:34`: idle・peek・back・hop）・☆入ると 1 回動く部品の状態機械（`motion/techniques/play-once/machine.ts:18`: static・armed・play・done）・アバター（Mixamo の動きを JSON に焼いた clip。`avatar/lib/figure.ts:94`） | CONV（`/contact/thanks/`）・アトリエのアバター | アバターだけ | SpriteSheet は 0 枚目の絵。アトリエは静止画。**.lottie は使わない**（下の「試して見送った候補」） |
| 17 | スケルタル／リギング／メッシュ変形／ブレンドステート | アトリエのアバター（VRM の skinned mesh・`AnimationMixer`〈`avatar/lib/figure.ts:78`〉・息の動きと身ぶりの crossfade〈fadeIn・fadeOut。`avatar/lib/figure.ts:106`・`:107`〉） | アトリエ（`avatar_spot`。全ページ） | あり（アトリエ） | 3D を出さず静止画 |
| 18 | フレームバイフレーム／スプライトシート | ★SpriteSheet（24 枚を横 1 列に並べた WebP 1 枚を CSS の `steps()` で送る。`motion/techniques/sprite-sheet/SpriteSheet.astro:73`・`:80`。☆最初は 0 枚目だけの小さな絵〈`tea-0.webp`。約 4KB〉で、連なり〈約 86KB〉は近づいて動かせるときだけ読む。`sprite-sheet.ts:50`） | CONV（`/contact/thanks/`。`day`） | なし | 0 枚目の絵のまま（連なりは読まない） |
| 19 | リアルタイムレンダリング／シェーダー | ★LiquidEther（素の WebGL2 の 8 本の shader。表示 `LiquidEther.tsx:243`・後処理 `:293`）・アトリエ（星空の `ShaderMaterial`。`atelier/lib/scene.ts:149`）・MetaBalls（`motion/vendor/react-bits/MetaBalls/MetaBalls.tsx:101`）・GlobeOsaka（大気。`motion/lib/globe/Globe.ts:142`） | CONV・アトリエ・`/services/` | あり | 静止画 |
| 20 | GPGPU／レンダーパイプライン | ★LiquidEther（速度の場を浮動小数の描き先 RG16F・R16F の 2 枚ずつで入れ替える ping-pong〈`LiquidEther.tsx:558`〉。splat → smooth → divergence → pressure〈32 回〉→ project → advect〈`:671`〉→ 表示の pass → ☆後処理の pass の多段の描画の流れ〈`:724`・`:733`〉） | CONV（締めの CTA バナーの装飾。MotionBlobs と入れ替える） | あり（1 つ） | 静止画（GPU の無い端末・WebGL2 や浮動小数の描き先が無い端末も同じ） |

### 自動で動き続けるものの印（`data-autoplay`。2026-12-18 の Task 10）

5 秒を超えて自分から動き続ける部品は、根に `data-autoplay` を付ける: AtelierHero（`atelier`）・ToolMarquee・CtaGlow・MotionBlobs（根が `display: contents` なので、数えるときは子の箱で測る）・LiquidEther・GlobeOsaka。1 画面に 2 つまで（トップは `e2e/a11y/pages.spec.ts` の「トップの章」で、上から下までスクロールしながら数える）。部品を足すときは、自分から動き続けるなら印を付ける。

### 1 ページの WebGL の文脈（上限と見込み）

**上限（2026-12-18 のコントローラーの裁定。Task 9C の修正ラウンド 2）: アトリエの舞台 1 ＋ ヘッダーの GooeyNav 1 ＋ 本文の WebGL 1 つまで。**
GooeyNav が出る幅（Desktop。md 以上かつ hover あり。quiet のページは水和しない）では最大 3 つ、出ない幅（Mobile）では最大 2 つ。
GooeyNav を別に数える理由: 止まっている間は rAF を回さず、ClientRouter で移るたびに文脈を手放す（`GooeyNav/GooeyNav.tsx` の `// perf:`。e2e の 20 往復で確かめた）。
以前（Task 9B）の「置き換え」の表は GooeyNav を「なし（CSS のフィルター）」と書いていたが誤りで、WebGL2 の文脈を 1 つ持つ（`canvas.getContext("webgl2")`）。修正ラウンド 1 で訂正した。

**Task 10〜14 への申し送り: 本文の WebGL は 1 ページに 1 つまで。** MotionBlobs（MetaBalls）・LiquidEther・GlobeOsaka（地球儀）・MetaBalls はどれか 1 つだけを置く（2 つを同じページに置かない。LiquidEther も 1 ページに 1 つ）。

| ページ | アトリエの舞台 | ヘッダーの GooeyNav（Desktop だけ） | 本文の WebGL（1 つまで） | 合計（Desktop ／ Mobile） |
| --- | --- | --- | --- | --- |
| `/` | 1 | 1 | MetaBalls（CTA）。LiquidEther に替えるなら MetaBalls を外す（2026-12-18 の Task 10 で MetaBalls のまま。LiquidEther は一時停止のボタンを自分で持ち、CtaGlow のボタンと重なるため） | 3 ／ 2 |
| `/services/` | 1 | 1 | 地球儀（GlobeOsaka）。CTA は CtaGlow（2D の canvas）のまま | 3 ／ 2 |
| サービス詳細 | 1 | 1 | なし（業務提携の MorphGallery は 2026-12-20 に WebGL をやめた。clip-path の拭き取りだけ） | 2 ／ 1 |
| `/about/`・`/pricing/`・ブログ記事 | 1 | 1 | MotionBlobs（MetaBalls）**か** LiquidEther のどちらか 1 つ（Task 10〜14 で決める） | 3 ／ 2 |
| `/contact/thanks/` | 1 | 1 | なし（SpriteSheet・MatchCut は CSS と SVG） | 2 ／ 1 |
| 規約・ポリシー（quiet） | 1 | 0（水和しない） | なし | 1 ／ 1 |
| ほか | 1 | 1 | なし | 2 ／ 1 |

アトリエの舞台は、ソフトウェア描画・動きを減らす設定では作らない（その端末では上の数から 1 を引く）。
SpriteSheet・TrimPath・MotionPath・Wipe・MatchCut は WebGL を使わない（CSS と SVG）。
LiquidEther・GooeyNav・MetaBalls（MotionBlobs）は、外す（ClientRouter で離れる）ときに `WEBGL_lose_context` で文脈を手放す（依存 `[]` の effect。`// perf:`。MetaBalls は修正ラウンド 2）。
e2e（`e2e/flows/motion-islands.spec.ts` の 20 往復）は、生きている文脈がこの上限（3）を超えず、工房の舞台が生きていることを確かめる。

### ScrollTrigger の見回り（`syncInterval`）を止めている理由（2026-12-18 の Task 10 の修正ラウンド 1）

章の頭（`story/client/chapter.ts`）は、GSAP 3.15.0 の ScrollTrigger の 250ms ごとの見回り（`_sync`。scroll の event を取りこぼしたときに位置を合わせ直す）を止めている。

- 理由: 見回りは止まっている間も 1 秒に 4 回 rAF を頼む。止めないと、章のあるページで「止まっているときは rAF が回らない」の検査（`e2e/a11y/motion*.spec.ts`）が成り立たず、端末も休めない
- 章の位置は scroll の event（各フレーム）だけで追える。ScrollTrigger は章の無いページへ移るときに `disable()` で止め、章を組み立てる直前に `enable()` で動かす。`enable()` は 250ms の見回りを作り直すので、そのたびに止め直す
- 確かめた環境: Playwright 1.64 の WebKit（webkit-2368。Linux）・iPhone 15 の画面（`devices["iPhone 15"]`）。1 フレームに画面 2 枚ぶんずつの速いスクロール（下へ・上へ・pin の途中への着地）と、1 フレームの中の連打の後、止まって 2 フレームの時点と 0.6 秒後で、pin の位置と語の不透明度（scrub の進み）が scroll の位置から計算した値と合う（`e2e/flows/story-webkit.spec.ts`）
- 確かめていないこと: iOS の実機の慣性スクロールとアドレスバーの伸び縮み。実機で章がずれたら、`chapter.ts` の `stopSyncInterval()` の呼び出しを外して既定の 250ms に戻す

## 試して見送った候補（設計書 §10）

| 候補                      | 依存の重さ                                                                 | 見送った理由                                                                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SplitText                 | gsap・@gsap/react（既存）、約 460 行                                       | 1 文字ずつ opacity 0 から出す作りで、日本語では文字の数だけ要素が増える。見出しが最初の HTML で読めない。BlurText（語ごと・最初の HTML は静止）で足りる                                 |
| ShinyText                 | なし、約 410 行                                                            | 文字の上を光が流れ続ける（5 秒を超える自動の動き。見出しごとに一時停止が要る）。文字色を背景のグラデーションで描くので、コントラストを axe で確かめられず、文字色を薄める禁止にも触れる |
| ScrollReveal・ScrollFloat | gsap（既存）、約 300〜350 行                                               | 語の opacity・blur をスクロールに結ぶので、スクロールの途中では本文が薄い（4.5:1 を割る）。章の見出しの浮かびは story の StoryChapter（Task 6・7）が持っていて重なる                    |
| MagicBento                | **@hugeicons/react・@hugeicons/core-free-icons（新規 2 つ）**、約 1,420 行 | 依存が増える。粒子・光が無限に回る（一時停止が要る）。カードが opacity 0 から出る。理念の 5 つの方法・サービスは今のカード（IconCard）と SpotlightCard で足りる                         |
| AnimatedList              | **@hugeicons（新規 2 つ）**、約 640 行                                     | 依存が増える。項目がスクロールで現れる作りで、困りごとの一覧は最初の HTML で全部読めることを正とする。章の浮かびと重なる                                                                |
| StaggeredMenu             | gsap（既存）、約 590 行                                                    | 動きを減らす設定の分岐が無い。Mobile のメニュー（SiteHeader のダイアログ）を全部替えることになり、NAV の作業（フォーカスの閉じ込め・a11y の検査）の範囲を越える                         |
| FlowingMenu               | **@hugeicons（新規 2 つ）**、約 740 行                                     | 依存が増える。hover で画像の帯が流れる作り（画像を前提にする）。項目が opacity 0 から出る                                                                                               |
| ASCIIText                 | なし、約 610 行                                                            | 文字を記号の絵にするので、404 の見出しが読みにくい。描き続ける（重い）。FuzzyText（2D の canvas・止められる）を選んだ（§10 の「FuzzyText か ASCIIText」）。2026-12-18 に 404 は DepthText に替えた                               |
| SplitFlapText（2026-12-18 の Task 9C） | なし | 文字を上・下・裏の板に何度も写す作りで、文字が HTML に複数回出る（読み上げ用の sr-only と aria-hidden の板。検索・コピーにも重なる）。「文字は HTML に 1 回」の決まりに触れる |
| StrokeText（同） | gsap（既存） | SVG の `<text>` に文字を写して線で描くので、文字が HTML に 2 回出る。11（トリムパス）は自作の TrimPath（文字ではなく図の線）で受け持つ |
| MaskedHeading（同） | gsap（既存） | 見出しを clip-path で隠してから見せる作りで、水和の前・JS なしの見出しの扱いを作り直すことになる。4（マット・ワイプ）は自作の Wipe（最初の HTML は全部見える形。修正ラウンド 1）だけで受け持つ（BorderGlow も受け持っていたが 2026-12-20 に消した） |
| Hyperspeed（同） | three（既存） | 道路と光の筋の three の場面で、本文の WebGL がもう 1 つ増え、置いた部品と合わせて本文に 2 つになる（上限は舞台 1 ＋ GooeyNav 1 ＋ 本文 1 つまで）。19・20 は LiquidEther（依存なし）で受け持つ |
| Cubes（同） | なし、約 740 行 | CSS 3D の立方体の格子。足りない技法が無く（1・13 は既存で足りる）、置く場面も無い |
| .lottie（`@lottiefiles/dotlottie-web`。同） | **新規 1 つ**（0.84.0。展開して約 5.7MB、WASM の描画器を含む） | 16（ベイク・ステートマシン）の正の形だが、(1) 取り込む版が、依存の取り込みの決まり（ほかのワークスペースの `minimumReleaseAge: 10080`・`trustPolicy: no-downgrade`）で選ばれる古い版になる。最新の 0.84.0 は 2026-12-15 の公開で 7 日に届かず、決まりのもとでは 1 つ前の版が入る（新しい版の直しが入らない。verdant-virgo の `pnpm-workspace.yaml` にはこの設定が無いが、緩めた扱いにしない）。これだけでは見送る理由にならないが、(2) 動きの素材（.lottie）を作る道具が手元に無く、外の素材は使わない、(3) WASM の重さが SpriteSheet（WebP 1 枚・約 86KB と数百行）より大きい。Blender で焼いたキーフレームの値（`techniques/sprite-sheet/frames.json`）と小さな状態機械（`machine.ts`）で同じことをした |

## 確かめ方

`e2e/flows/motion-islands.spec.ts`（`pnpm e2e`。dev サーバー。2026-12-18 の Task 9C の部品は末尾の describe）が、作業用のページ `/dev-fixtures/motion/`（開発のときだけ。本番のビルドに出ない）で、動きを減らす設定で動かない（2 枚の撮影が一致）・自動で動き続けるものに一時停止のボタン・focus-visible で hover と同じ反応・axe の違反 0・JavaScript なしで中身が読める・項目 0 件で何も出さない、を確かめる。
WebGL の部品（LiquidEther）は、`e2e/support/motion.ts` の `pretendGpu`（GPU のふり）・`pretendSoftware`（ソフトウェア描画のふり。検証の機械に頼らない）・
`pretendNoWebgl2`（WebGL1 だけの端末のふり）・`trackContexts`（作られた文脈を数える）で確かめる。CTA バナーの装飾の白い文字のコントラストは、
文字を隠して撮ったスクリーンショットの画素の相対輝度（sharp で読む）から測る（作業用のページ `/dev-fixtures/motion-cta/`）。自作の部品の式（突風の周波数・状態機械・進み具合）は `tests/modules/motion/` の単体テスト。

### 2026-12-18（Task 10C の Step 4b。設計書 4.7・4.8 節。editorial の部品の動き）

Counter・GradualBlur・Shuffle・ScrollReveal は shadcn CLI（`@react-bits/<Name>-TS-TW`）で取り込み、`package.json` などが 1 バイトも変わらないことを確かめてから移した。
Carousel・MagicBento・AnimatedList は CLI が新しい依存（`@hugeicons/react`・`@hugeicons/core-free-icons`）を `pnpm add` しようとするため、レジストリの JSON から写し、図標を既存の `lucide-react` に置き換えた（`// perf:`。依存を足さない）。

| ディレクトリ | 取り込み日 | 依存（新しく足したもの） | 包み（island） | 置く場面 | こちらの主な変更 |
| --- | --- | --- | --- | --- | --- |
| `Carousel` | 2026-12-18 | なし（JSON から写した。図標は lucide-react） | SwipeCarouselIsland | editorial の Swipe（スマホの横スライド） | 領域・前後のボタンの名前を渡せる（日本語）。ボタン 44×44px・外から shadcn の buttonVariants。位置は「2 / 6」・14px。中身の高さに合わせる（fitContent）。2026-12-18（Step 5）: 帯は親の幅いっぱい（baseWidth 100%）・見切れ 8px で、1 枚を画面の幅の約 85% にした。Tab で見切れたカードのリンクに来たらそのカードへ送る。1 枚の名前は「1 / 3」。2026-12-20（最終レビューの直し 18。`// perf:`）: 1 枚の高さの下限 `minCardHeight`（差し替える前の静的な li の高さ）と、幅を描く前に測る layout effect（原本は最初の 1 フレームを仮の幅 300px で描き、高さが変わって下の文が動いた）を足した。2026-12-20（16b。`// a11y:`）: 容れ物の役割を `role` で渡せる（島は `group`。外側の章の section と同じ名前の region が二重になっていた）。`keepFocusable` で全部のスライドを描く（`visibility: hidden` にしない。画面の外のスライドは外側の枠が `overflow-x: clip` で切る。slide・scale のとき。中のリンクに Tab・Shift+Tab で届かなかった）。動き出す前から中の 1 枚にフォーカスがあれば、その 1 枚へ送る。2026-12-20（16b の修正 2。`// a11y:`）: 自動送りでないときは位置の表示（`data-carousel-pos`）を `aria-live="polite"`・`aria-atomic="true"` にし、スライドの並び（原本は `aria-live="polite"`）を `off` にした。原本は visibility が hidden から visible に替わったスライド（今の 1 枚ではなく見切れの 1 枚）を読ませていたが、`keepFocusable` で全部が常に見えると何も読まれなくなったため。今は「次へ」で「2 / 6」が 1 回読まれる。2026-12-20（16b の修正 3。`// a11y:`）: 前後のボタンは端で `disabled` ではなく `aria-disabled="true"`（押しても何もしない）。`disabled` だと、「次へ」を押して最後に着いた瞬間にフォーカスが body に落ち（2.4.3）、Tab で最後のスライドまで進むと「次へ」が Tab の順から消えた |
| `GradualBlur` | 2026-12-18 | なし | SwipeCarouselIsland | Swipe の端の見切れ | 原本のまま（aria-hidden・pointer-events: none は原本）。2026-12-18 19:25（Step 4c）: 渡す値を軽くした（幅 1rem・強さ 0.75・層 3） |
| `AnimatedList` | 2026-12-18 | なし（JSON から写した。図標は lucide-react） | AnimatedIndexList（素の script の reveal-list.ts。2026-12-19 から） | editorial の IndexList | 読む一覧の形（semantics="list"）を足した: ol／ul と li のまま、選ぶ動き（listbox・矢印キー・hover）を使わない。水和の前は隠さない。動きを減らす設定・水和のときもう画面にある一覧は動かさない |
| `Counter` | 2026-12-18 | なし | CounterValueIsland | editorial の KeyFigure | 原本のまま（最初から最終の値・sr-only の読み上げ 1 回・動きを減らす設定では回らない、は原本）。2026-12-19（修正 1）に `// perf:` を 1 つ: 数字の `will-change: transform` を回っている間だけにした（原本は常時で、トップの 2 つで合成の層が 70 枚）。島は、最初の HTML・JS が無いとき・動きを減らす設定のときに最終の値の文字だけを出し、水和の後で動いてよいときだけ Counter に差し替える（数字の帯 約 115 要素を最初の HTML から外す。箱の大きさは同じ） |
| `Shuffle` | 2026-12-18 | なし（gsap・@gsap/react は既存） | ShuffleNumber（素の script の shuffle-number.ts。2026-12-19 から） | editorial の ChapterHead の章番号 | 動く前も見せる（原本は invisible）。大文字化・4rem・既定の書体を外す |
| `ScrollReveal` | 2026-12-18 | なし（gsap は既存） | ScrollRevealTextIsland | editorial の Pull | 置く要素（h2 固定 → p・blockquote）。語はサーバーの splitWords。見出し以外は sr-only で元の文 1 回。余白・大きさの既定を外す |
| `MagicBento` | 2026-12-18 | なし（JSON から写した。図標は lucide-react） | BentoGalleryIsland | editorial の Gallery（トップの 03。スマホだけ） | 一覧（role=list・listitem）として読ませる。focus-visible でも光る。2026-12-18 19:25（Step 4c）: 見出しだけのパネル（2 列）にし、押すと shadcn/ui の Dialog（`@/components/ui/dialog`）で本文を開く。本文は HTML に 1 回だけ置き、開いている間だけモーダルの中へ移す |

### 2026-12-19（Task 10C の修正 1。レビューの Important 1。トップの島を 41 から 22 に減らす）

トップの島が 21 から 41 に増え、TBT が約 170ms 悪くなり、ページの入れ替え（動きを減らす設定で 200ms 未満）の e2e が落ちた。
React Bits の見た目と動きはそのままにして、動かす仕組み（ランタイム）だけを素の script・1 つの島に移した。原本のファイル（`Shuffle.tsx`・`AnimatedList.tsx`・`StarBorder.tsx`・`TiltedCard.tsx`）は消さない。

| 原本 | 前 | 今 | 原本から写した動き |
| --- | --- | --- | --- |
| `Shuffle` | ShuffleNumberIsland（章番号ごとに島。トップに 8） | `Shuffle/shuffle-number.ts`（`ShuffleNumber.astro` の onPage の script。見張りは 1 つ） | slide の効果・右へ送る（shuffleDirection "right"）・1 字 0.35 秒・power3.out（cubic-bezier(0.215, 0.61, 0.355, 1)）・偶数と奇数の字で遅らせる（stagger 0.03）・画面の下から少し入ったら 1 回だけ。字の帯（元の字・写し 2 つ）を左から送る形も原本のまま。GSAP の代わりに Web Animations |
| `AnimatedList` | AnimatedIndexListIsland（一覧ごとに島。トップに 7。本文が島の props に JSON で入っていた） | `AnimatedList/reveal-list.ts`（`AnimatedIndexList.astro` の onPage の script。見張りは 1 つ） | 下から 28px・0.98 倍・透明から現れる・transform 620ms のばね（linear() の式。使えないときは cubic-bezier(0.34, 1.4, 0.64, 1)）・opacity 300ms・1 行ずつ 0.08 秒遅らせる・画面の下 10% を除いて入ったら。読み込んだときにもう画面にある一覧・動きを減らす設定では動かさない |
| `StarBorder` | StarOnceIsland（島）＋ CtaGlow の StarBorderIsland（島） | 原本の useEffect の中身を `StarBorder/star-border.ts` の `mountStarBorder` へ移した。`StarBorder.tsx`（CtaGlow の島）と `StarOnce.astro`（素の script）が共有する | 星と尾を canvas に描く仕組みは原本のまま（中身を移しただけ）。StarOnce の設定（星 1 つ・太さ 2・尾 0.35・光 0.6・1 周 3.2 秒で止まる）も前の島と同じ |
| `TiltedCard` | トップのサービスの 4 枚を 1 枚ずつ Tilt3d（島 4 つ） | `Tilt3dList`（一覧〈ul・li〉ごと 1 つの島 `TiltedCardListIsland`。中は前と同じ `TiltedCardIsland` を 4 つ描く） | 振る舞いは Tilt3d と同じ（傾き・浮き・キーボード・指・動きを減らす設定）。サービス一覧（`/services/`）は 1 枚ずつの Tilt3d のまま |
| `Carousel` | SwipeCarouselIsland に 1 枚ずつの中身（本文）を props で渡していた | 中身は渡さない。いつも静的な一覧の li（`[data-swipe-item]`）の中身を移して見せる。中の島（Tilt3dList）が水和してから移す | 原本の動きは変えない |
