import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';

import SettingsScreen from './src/SettingsScreen';
import { loadSettings } from './src/settings';
import StreamScreen from './src/StreamScreen';

// Two screens, switched with plain state (D-051): the app is too small to need a navigation library.
export default function App() {
  // undefined = still reading the Keychain, null = nothing saved yet.
  const [settings, setSettings] = useState(undefined);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    loadSettings().then(setSettings);
  }, []);

  if (settings === undefined) return null;

  function onSaved(saved) {
    setSettings(saved);
    setEditing(false);
  }

  return (
    <>
      {settings === null || editing ? (
        <SettingsScreen
          initial={settings}
          onSaved={onSaved}
          onCancel={settings ? () => setEditing(false) : undefined}
        />
      ) : (
        <StreamScreen settings={settings} onOpenSettings={() => setEditing(true)} />
      )}
      <StatusBar style="auto" />
    </>
  );
}
