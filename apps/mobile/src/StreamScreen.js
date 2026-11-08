// The main screen: one big Start/Stop button and the connection status (P4-T05, D-051).
// There is no camera preview on purpose: the user is blind and drawing it costs battery.
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { createPublisher } from './publisher';

const KEEP_AWAKE_TAG = 'streaming';

/**
 * @param {{ settings: import('./settings').Settings, onOpenSettings: () => void }} props
 */
export default function StreamScreen({ settings, onOpenSettings }) {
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

  function toggle() {
    if (status.running) {
      publisherRef.current.stop();
      return;
    }
    // A new publisher per Start, so it always uses the latest saved settings.
    publisherRef.current = createPublisher({ settings, onStatus: setStatus });
    publisherRef.current.start();
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        BlindAssist
      </Text>
      <Text style={styles.status} accessibilityLabel={`Status: ${status.text}`}>
        {status.text}
      </Text>
      <Pressable
        style={[styles.bigButton, status.running && styles.bigButtonStop]}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={status.running ? 'Stop streaming' : 'Start streaming'}
      >
        <Text style={styles.bigButtonText}>{status.running ? 'Stop' : 'Start'}</Text>
      </Pressable>
      <Pressable
        style={styles.secondary}
        onPress={onOpenSettings}
        disabled={status.running}
        accessibilityRole="button"
        accessibilityState={{ disabled: status.running }}
      >
        <Text style={[styles.secondaryText, status.running && styles.disabledText]}>Settings</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 24,
    paddingTop: 80,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  status: {
    fontSize: 36,
    fontWeight: 'bold',
    textAlign: 'center',
    marginVertical: 32,
  },
  bigButton: {
    flex: 1,
    backgroundColor: '#000',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigButtonStop: {
    backgroundColor: '#b00020',
  },
  bigButtonText: {
    color: '#fff',
    fontSize: 64,
    fontWeight: 'bold',
  },
  secondary: {
    padding: 24,
    alignItems: 'center',
  },
  secondaryText: {
    fontSize: 22,
  },
  disabledText: {
    color: '#767676',
  },
});
