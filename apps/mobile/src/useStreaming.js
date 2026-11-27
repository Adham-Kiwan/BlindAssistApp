// The camera stream as a React hook (P7-T01, D-066). This is the logic that lived in StreamScreen
// (P4-T05) moved out of the screen, so the main screen can start streaming from the Talk button too.
// publisher.js does the real work and is unchanged.
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { createPublisher } from './publisher';

const KEEP_AWAKE_TAG = 'streaming';

/**
 * @param {import('./settings').Settings} settings
 * @returns {{ status: { running: boolean, text: string }, start: () => void, stop: () => void }}
 */
export function useStreaming(settings) {
  const [status, setStatus] = useState({ running: false, text: 'stopped' });
  // A ref, not state: replacing the publisher must not redraw the screen.
  const publisherRef = useRef(null);

  // iOS would lock the phone mid-walk and that stops the camera. Only while streaming, so the phone
  // locks normally the rest of the time. The cleanup runs when `running` turns false.
  useEffect(() => {
    if (!status.running) return undefined;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG);
    };
  }, [status.running]);

  // "inactive" (Control Center, a notification) is left alone: the camera keeps working (D-052).
  useEffect(() => {
    if (!status.running) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') publisherRef.current.pause();
      if (state === 'active') publisherRef.current.resume();
    });
    return () => subscription.remove();
  }, [status.running]);

  // Leaving the screen (opening Settings) stops the stream, so it never runs with old settings.
  useEffect(
    () => () => {
      console.log('[camera] screen closed → stop'); // TEMP P7 by-ear debug
      publisherRef.current?.stop();
    },
    [],
  );

  function start() {
    if (status.running) return;
    // A new publisher per start, so it always uses the latest saved settings.
    // TEMP P7 by-ear debug: log every camera status, to find what stops the stream.
    publisherRef.current = createPublisher({
      settings,
      onStatus: (s) => {
        console.log(`[camera] ${s.text}`);
        setStatus(s);
      },
    });
    publisherRef.current.start();
  }

  function stop() {
    console.log(`[camera] stop() called\n${new Error().stack}`); // TEMP P7 by-ear debug
    publisherRef.current?.stop();
  }

  return { status, start, stop };
}
