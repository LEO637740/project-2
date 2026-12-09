import { useEffect, useRef, useState } from 'react';
import Hls from './vendor/hls.js-1.7.4/hls.light.min.mjs';
import './field-camera.css';

type CameraProps = { url?: string; plotName: string };
type Playback = 'connecting' | 'playing' | 'paused' | 'ended' | 'buffering' | 'blocked' | 'failed';

const labels: Record<Playback, string> = {
  connecting: '正在连接摄像头…',
  playing: '正在播放',
  paused: '已暂停',
  ended: '视频已播放完毕',
  buffering: '正在等待视频数据…',
  blocked: '请点播放按钮查看现场。',
  failed: '画面连接中断。请检查网络、摄像头和播放地址的有效期。',
};

function CameraStream({ source, plotName }: { source: URL; plotName: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Playback>('connecting');
  const href = source.href;
  const path = source.pathname;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let hls: Hls | undefined;
    let closed = false;
    let shouldAutoPlay = true;
    let lastTime = 0;
    let lastProgress = Date.now();
    let watching = true;
    const listeners = new AbortController();
    const watch = window.setInterval(() => {
      if (watching && Date.now() - lastProgress > 30_000) fail();
    }, 2000);

    function close() {
      if (closed || !video) return;
      closed = true;
      listeners.abort();
      window.clearInterval(watch);
      hls?.destroy();
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    function fail() {
      if (closed) return;
      close();
      setStatus('failed');
    }
    const on = (event: string, handler: () => void) =>
      video.addEventListener(event, handler, { signal: listeners.signal });

    const nativeHls = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
    const progressive = /\.(mp4|webm|m4v)$/i.test(path);

    setStatus('connecting');
    on('error', fail);
    on('ended', () => {
      if (progressive) {
        watching = false;
        setStatus('ended');
      } else {
        fail();
      }
    });
    on('canplay', () => {
      if (!shouldAutoPlay) return;
      shouldAutoPlay = false;
      void video.play().catch((error: DOMException) => {
        if (closed || error.name === 'AbortError') return;
        if (error.name !== 'NotAllowedError') { fail(); return; }
        watching = false;
        setStatus('blocked');
      });
    });
    on('play', () => {
      watching = true;
      lastProgress = Date.now();
      setStatus('buffering');
    });
    on('playing', () => {
      lastProgress = Date.now();
      setStatus('playing');
    });
    on('timeupdate', () => {
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        lastProgress = Date.now();
      }
    });
    on('waiting', () => { if (!video.paused) setStatus('buffering'); });
    on('pause', () => { watching = false; setStatus('paused'); });

    if (progressive || (nativeHls && navigator.vendor.startsWith('Apple'))) {
      video.src = href;
    } else if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: false, debug: false });
      hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) fail(); });
      hls.on(Hls.Events.MEDIA_ATTACHED, () => hls?.loadSource(href));
      hls.attachMedia(video);
    } else if (nativeHls) {
      video.src = href;
    } else {
      fail();
    }
    return close;
  }, [href, path, attempt]);

  return <section className="cm-field-camera" aria-label={`${plotName}现场监控`}>
    <video ref={videoRef} controls playsInline muted hidden={status === 'failed'} aria-label={`${plotName}现场视频`}/>
    <div className="cm-field-camera-status">
      <span role="status">{labels[status]}</span>
      {status === 'failed' && <button type="button" onClick={() => setAttempt(count => count + 1)}>重新连接</button>}
    </div>
  </section>;
}

export function FieldCamera({ url, plotName }: CameraProps) {
  let source: URL | undefined;
  if (url?.trim()) {
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) source = parsed;
    } catch { /* Show the configuration message for malformed URLs. */ }
  }
  if (!source) return <div className="cm-field-camera-empty" role="status">
    <strong>{plotName} · 现场监控（支持海康萤石云 / NVR HLS 流）</strong>
    <p>{url?.trim() ? '请配置 HTTPS 播放地址，并移除地址中的设备账号和密码。' : '此地块尚未配置海康或 HLS 摄像头播放地址。'}</p>
  </div>;
  return <CameraStream key={JSON.stringify([plotName, source.href])} source={source} plotName={plotName}/>;
}
