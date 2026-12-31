import { useEffect, useState } from 'react';

export interface ConnectivityState {
  isOnline: boolean;
  lastChangedAt: string | null;
  wasOfflineSinceMount: boolean;
}

function readNavigatorOnline(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') {
    return true;
  }
  return navigator.onLine;
}

export function useConnectivity(): ConnectivityState {
  const [isOnline, setIsOnline] = useState<boolean>(() => readNavigatorOnline());
  const [lastChangedAt, setLastChangedAt] = useState<string | null>(null);
  const [wasOfflineSinceMount, setWasOfflineSinceMount] = useState<boolean>(
    () => !readNavigatorOnline()
  );

  useEffect(() => {
    const syncState = () => {
      const onlineNow = readNavigatorOnline();
      setIsOnline(onlineNow);
      setLastChangedAt(new Date().toISOString());
      if (!onlineNow) {
        setWasOfflineSinceMount(true);
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      setLastChangedAt(new Date().toISOString());
    };
    const handleOffline = () => {
      setIsOnline(false);
      setLastChangedAt(new Date().toISOString());
      setWasOfflineSinceMount(true);
    };

    // Synchronize on mount cleanly in case state changed before listeners registered.
    if (readNavigatorOnline() !== isOnline) {
      syncState();
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOnline, lastChangedAt, wasOfflineSinceMount };
}
