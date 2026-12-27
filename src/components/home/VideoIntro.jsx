import { useEffect, useRef, useState } from 'react';
import { useLocale } from '../../i18n/useLocale';
import videos from '../../data/pageIntroVideos.json';

function BackgroundVideo({ asset }) {
  const { t } = useLocale();
  const frame = useRef(null), player = useRef(null), syncPlayback = useRef(null);
  const userPaused = useRef(false), manualPlay = useRef(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = player.current;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const source = window.matchMedia('(max-width:767px)').matches ? asset.mobile : asset.desktop;
    let visible = false;
    const sync = () => {
      const allowed = visible && !document.hidden && !userPaused.current && (!motion.matches || manualPlay.current);
      if (allowed) {
        if (video.getAttribute('src') !== source) video.src = source;
        if (video.paused) video.play().catch(() => { /* The poster and explicit play remain available. */ });
      } else video.pause();
    };
    syncPlayback.current = sync;
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= .15;
      sync();
    }, { threshold: [0, .15], rootMargin: '-80px 0px 0px' });
    // On phones the scene precedes the copy; pause once the actual scene leaves view.
    observer.observe(video);
    const motionChanged = () => { manualPlay.current = false; sync(); };
    motion.addEventListener('change', motionChanged);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', motionChanged);
      document.removeEventListener('visibilitychange', sync);
      syncPlayback.current = null;
      video.pause();
    };
  }, [asset.desktop, asset.mobile]);

  const toggle = () => {
    userPaused.current = !player.current.paused;
    if (!userPaused.current) manualPlay.current = true;
    syncPlayback.current?.();
  };

  return <div ref={frame} className="page-intro-film">
    <video ref={player} poster={asset.poster} width={asset.width} height={asset.height}
      muted loop playsInline preload="none" aria-hidden="true"
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
    <button type="button" className="page-intro-pause" onClick={toggle}
      aria-label={t(playing ? 'home.pageVideo.pause' : 'home.pageVideo.play')}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        {playing ? <path d="M8 5v14M16 5v14" /> : <path d="m9 5 10 7-10 7V5Z" />}
      </svg>
    </button>
  </div>;
}

export default function VideoIntro({ page, children }) {
  return <div className={`page-intro-video page-intro-video--${page}`}>
    <BackgroundVideo asset={videos[page]} />
    <div className="container">{children}</div>
  </div>;
}
