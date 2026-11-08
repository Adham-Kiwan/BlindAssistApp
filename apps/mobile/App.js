import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { Button, StyleSheet, Text, TextInput, View } from 'react-native';
import { mediaDevices } from 'react-native-webrtc';

import { publishWhip } from './src/whip';

// Temporary test screen for the WHIP client (P4-T04, D-050). P4-T05 replaces it with the camera UI
// and a saved settings screen. Nothing typed here is saved or built into the app (D-045).
export default function App() {
  const [address, setAddress] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('stopped');
  const [running, setRunning] = useState(false);
  // Refs, not state: changing these must not redraw the screen.
  const publishRef = useRef(null);
  const cameraRef = useRef(null);

  function releaseCamera() {
    cameraRef.current?.getTracks().forEach((track) => track.stop());
    cameraRef.current = null;
  }

  async function start() {
    setRunning(true);
    try {
      setStatus('opening camera…');
      // Rear camera, no audio track: audio is never sent or stored.
      cameraRef.current = await mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'environment', width: 640, height: 480, frameRate: 15 },
      });
      setStatus('sending offer to MediaMTX…');
      publishRef.current = await publishWhip({
        whipUrl: `http://${address.trim()}:8889/live/whip`,
        user: user.trim(),
        password,
        track: cameraRef.current.getVideoTracks()[0],
        onConnectionState: setStatus,
      });
    } catch (error) {
      setStatus(`error: ${error.message}`);
      releaseCamera();
      setRunning(false);
    }
  }

  async function stop() {
    await publishRef.current?.stop();
    publishRef.current = null;
    releaseCamera();
    setRunning(false);
    setStatus('stopped');
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>BlindAssist</Text>
      <TextInput
        style={styles.input}
        placeholder="Mac address (192.168.x.x)"
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="numbers-and-punctuation"
      />
      <TextInput
        style={styles.input}
        placeholder="Publish user"
        value={user}
        onChangeText={setUser}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <TextInput
        style={styles.input}
        placeholder="Publish password"
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      <Button title="Start" onPress={start} disabled={running} />
      <Button title="Stop" onPress={stop} disabled={!running} />
      <Text style={styles.status}>{status}</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    marginBottom: 16,
  },
  input: {
    alignSelf: 'stretch',
    borderWidth: 1,
    borderColor: '#888',
    borderRadius: 8,
    fontSize: 18,
    padding: 12,
    marginBottom: 12,
  },
  status: {
    fontSize: 20,
    marginTop: 16,
    textAlign: 'center',
  },
});
