# 動画の書き出し（builtin campaign-video-render）のイメージ（2026-12-25。ADR-37。取り決め 6 節）。
#
# 上流の hyperframes-renderer:<版>（hyperframes の `render --docker` が、信頼できる見本のプロジェクトで 1 回作るもの）の上に、
# root 以外の uid（docker run --user <uid>:<gid>）で書き出せるようにする 1 層だけを足す。
#   - 上流の Dockerfile.render は chrome-headless-shell を /root/.cache/puppeteer（arm64 は /root/.cache/ms-playwright）に入れ、
#     ENTRYPOINT の hf-render が PRODUCER_HEADLESS_SHELL_PATH にそのパスを入れる。/root は 0700 なので、root 以外では
#     hyperframes の existsSync がそのパスを見られず、Chrome を起動できない（ネットワークなしでは取りにも行けない）。
#   - そこで /root を 0755 にし、/root/.cache の下を誰でも読める・たどれるようにする（書き込みの権限は足さない。a+rX だけ）。
#   - PUPPETEER_CACHE_DIR は、--user の uid では HOME が / になり（campaign-video-render は HOME=/tmp を渡す）、puppeteer が
#     既定のキャッシュ（$HOME/.cache/puppeteer）を探せないための目印。hyperframes が Chrome を選ぶのは PRODUCER_HEADLESS_SHELL_PATH（hf-render が入れる）。
#
# 作り方（人が 1 回。上流のイメージを作った後。setup/manual-steps.md の 7.13 の 5）:
#   docker build --pull=false --network none -t comegin-video-render:0.10.59 onprem/video-render
# ネットワークを使う RUN は入れない（--network none で作れること）。上流の版を上げたら、HYPERFRAMES_VERSION とタグ・
# backend/control-plane/src/config.ts の DEFAULT_VIDEO_RENDER_IMAGE を合わせる（--build-arg HYPERFRAMES_VERSION=<版>）。
ARG HYPERFRAMES_VERSION=0.10.59
FROM hyperframes-renderer:${HYPERFRAMES_VERSION}

RUN chmod 755 /root \
    && chmod -R a+rX /root/.cache

ENV PUPPETEER_CACHE_DIR=/root/.cache/puppeteer
