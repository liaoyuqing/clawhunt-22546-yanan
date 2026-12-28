import { useEffect, useRef, useState } from 'react';

export function useConnectivity(onReconnect: () => void): boolean {
  const [online, setOnline] = useState<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);
  const cbRef = useRef(onReconnect);
  cbRef.current = onReconnect;
  useEffect(() => {
    let mounted = true;
    let wasOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const markOnline = () => {
      if (!wasOnline) { wasOnline = true; cbRef.current(); }
      setOnline(true);
    };
    const handleOnline = () => { if (mounted) markOnline(); };
    const handleOffline = () => { wasOnline = false; if (mounted) setOnline(false); };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const probe = async () => {
      if (!mounted) return;
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (!mounted) return;
        if (res.ok) markOnline(); else { wasOnline = false; setOnline(false); }
      } catch (err) { wasOnline = false; if (mounted) setOnline(false); }
    };
    probe();
    const timer = window.setInterval(probe, 2000);
    return () => { mounted = false; window.removeEventListener('online', handleOnline); window.removeEventListener('offline', handleOffline); window.clearInterval(timer); };
  }, []);
  return online;
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState<number>(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState<boolean>(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const handler = () => setMatches(mq.matches);
    handler();
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler);
    return () => { if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', handler); };
  }, [query]);
  return matches;
}
