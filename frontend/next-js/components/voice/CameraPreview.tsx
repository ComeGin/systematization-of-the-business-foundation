"use client";

import Box from "@cloudscape-design/components/box";
import { type TrackReference, useLocalParticipant, VideoTrack } from "@livekit/components-react";
import { Track } from "livekit-client";

/**
 * 自分のカメラの映像（セルフビュー）。カメラを入れている間だけ映す。
 * 映すのはブラウザが取り込んだローカルの映像そのもの（SFU を経由しないので遅れず、通信も増えない）。
 * 左右は反転しない（エージェントに届くのと同じ向き。カメラに書類を映したときも文字がそのまま読める。2026-12-10 の利用者の希望）。
 */
export function CameraPreview() {
  const { localParticipant, cameraTrack, isCameraEnabled } = useLocalParticipant();

  // ミュート中（カメラを切った直後など）は映像が止まった 1 枚になるので、映さない
  if (!isCameraEnabled || !cameraTrack?.track || cameraTrack.isMuted) return null;

  const trackRef: TrackReference = { participant: localParticipant, publication: cameraTrack, source: Track.Source.Camera };

  return (
    <div>
      <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 9", borderRadius: 8, overflow: "hidden", background: "#0f141a" }}>
        <VideoTrack
          trackRef={trackRef}
          aria-label="あなたのカメラの映像"
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </div>
      <Box variant="small" color="text-body-secondary">
        あなたのカメラの映像です（エージェントに届くのと同じ向きで、左右を反転していません）。エージェントは「カメラに映っている〜は？」と聞いたときだけ、その時点の 1 枚を読み取ります（画面共有をしているときは画面共有が優先）。
      </Box>
    </div>
  );
}
