import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
// This import throws at start-up if the native WebRTC code is missing from the build.
import { mediaDevices } from 'react-native-webrtc';

// Placeholder screen for the first device build (P4-T06). P4-T05 replaces it with the camera UI.
export default function App() {
  const [webrtcStatus, setWebrtcStatus] = useState('WebRTC: checking…');

  // Asking the library for the device list proves its native code really answers.
  // It only lists the devices: the camera is not opened.
  useEffect(() => {
    mediaDevices
      .enumerateDevices()
      .then((devices) => setWebrtcStatus(`WebRTC OK: ${devices.length} devices`))
      .catch((error) => setWebrtcStatus(`WebRTC failed: ${error.message}`));
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>BlindAssist</Text>
      <Text style={styles.status}>{webrtcStatus}</Text>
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
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
  },
  status: {
    fontSize: 20,
    marginTop: 16,
  },
});
