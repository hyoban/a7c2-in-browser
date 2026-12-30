import type { CapturedPhoto, ViewfinderEngine } from './viewfinder';
import { videoTiming, type CameraSettings } from './cameraSettings';
import { slowQuickEncoder } from './slowQuick';

export function recordSensor(
  vf: ViewfinderEngine,
  mic: MediaStream | null,
  settings: CameraSettings,
  slowQuick: boolean,
  onFinish: (clip: CapturedPhoto | null) => void,
) {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  const { capture, playback } = videoTiming(settings, slowQuick);
  const start = Date.now();
  const info = vf.metadata(start);
  let failed = false;
  const save = (blob: Blob | null) => {
    if (failed || !blob?.size) return onFinish(null);
    const reader = new FileReader();
    reader.onerror = () => onFinish(null);
    reader.onload = () =>
      onFinish(
        typeof reader.result !== 'string'
          ? null
          : {
              ...info,
              video: true,
              dataUrl: reader.result,
              filename: 'C' + start + (blob.type.startsWith('video/mp4') ? '.MP4' : '.WEBM'),
            },
      );
    reader.readAsDataURL(blob);
  };
  const encoder = slowQuick ? slowQuickEncoder(canvas, playback) : null;
  let recorder: MediaRecorder | undefined;
  if (!encoder) {
    const stream = canvas.captureStream(capture);
    for (const track of mic?.getAudioTracks() ?? []) {
      if (track.readyState === 'live') stream.addTrack(track);
    }
    const chunks: Blob[] = [];
    try {
      const mimeType = [
        mic ? 'video/webm;codecs=vp8,opus' : 'video/webm;codecs=vp8',
        'video/mp4',
        'video/webm',
      ].find((type) => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 });
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () => {
        failed = true;
      };
      recorder.onstop = () => {
        clearInterval(timer);
        clearTimeout(limit);
        stream.getVideoTracks().forEach((t) => t.stop());
        save(new Blob(chunks, { type: recorder!.mimeType.split(';')[0] }));
      };
      recorder.start(1000);
    } catch (error) {
      stream.getVideoTracks().forEach((t) => t.stop());
      throw error;
    }
  }
  const draw = () => {
    try {
      vf.renderVideo(ctx);
      encoder?.capture();
    } catch {
      failed = true;
      stop();
    }
  };
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    clearTimeout(limit);
    if (encoder) void encoder.finish().then(save, () => save(null));
    else if (recorder?.state === 'recording') recorder.stop();
  };
  const timer = window.setInterval(draw, 1000 / capture);
  const limit = window.setTimeout(stop, 60000);
  draw();
  return { start, stop };
}
