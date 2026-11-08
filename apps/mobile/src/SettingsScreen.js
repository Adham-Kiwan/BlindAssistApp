// Where the Mac's address and the publish account are typed and saved (P4-T05, D-045).
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { saveSettings } from './settings';

/**
 * @param {{ initial: import('./settings').Settings | null,
 *           onSaved: (settings: import('./settings').Settings) => void,
 *           onCancel?: () => void }} props  no `onCancel` on first launch: there is nothing to go back to
 */
export default function SettingsScreen({ initial, onSaved, onCancel }) {
  const [address, setAddress] = useState(initial?.address ?? '');
  const [user, setUser] = useState(initial?.user ?? '');
  const [password, setPassword] = useState(initial?.password ?? '');
  const [error, setError] = useState('');

  async function save() {
    const result = await saveSettings({ address, user, password });
    if (result.error) setError(result.error);
    else onSaved(result.settings);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        Settings
      </Text>
      <TextInput
        style={styles.input}
        placeholder="Mac address (192.168.x.x)"
        accessibilityLabel="Mac address"
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="numbers-and-punctuation"
      />
      <TextInput
        style={styles.input}
        placeholder="Publish user"
        accessibilityLabel="Publish user"
        value={user}
        onChangeText={setUser}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <TextInput
        style={styles.input}
        placeholder="Publish password"
        accessibilityLabel="Publish password"
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable style={styles.button} onPress={save} accessibilityRole="button">
        <Text style={styles.buttonText}>Save</Text>
      </Pressable>
      {onCancel ? (
        <Pressable style={styles.secondary} onPress={onCancel} accessibilityRole="button">
          <Text style={styles.secondaryText}>Cancel</Text>
        </Pressable>
      ) : null}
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
    fontSize: 36,
    fontWeight: 'bold',
    marginBottom: 24,
  },
  input: {
    borderWidth: 1,
    borderColor: '#555',
    borderRadius: 8,
    fontSize: 20,
    padding: 14,
    marginBottom: 14,
  },
  error: {
    color: '#b00020',
    fontSize: 18,
    marginBottom: 14,
  },
  button: {
    backgroundColor: '#000',
    borderRadius: 8,
    padding: 20,
    alignItems: 'center',
  },
  buttonText: {
    color: '#fff',
    fontSize: 24,
    fontWeight: 'bold',
  },
  secondary: {
    padding: 20,
    alignItems: 'center',
  },
  secondaryText: {
    fontSize: 20,
  },
});
