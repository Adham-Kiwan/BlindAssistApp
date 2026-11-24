// The app's main screen (P7-T01, D-066): one huge Talk button, with the stream status above it and
// the small controls below. Replaces StreamScreen (P4-T05). There is still no camera preview: the
// user is blind and drawing it costs battery.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAssistant } from './useAssistant';
import { useStreaming } from './useStreaming';

// What the Talk button says in each phase.
const TALK_LABEL = {
  idle: 'Talk',
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking',
};

/**
 * @param {{ settings: import('./settings').Settings, onOpenSettings: () => void }} props
 */
export default function MainScreen({ settings, onOpenSettings }) {
  const streaming = useStreaming(settings);
  const assistant = useAssistant({
    settings,
    lang: 'en',
    ensureStreaming: streaming.start,
  });
  const running = streaming.status.running;

  return (
    <View style={styles.container}>
      <Text style={styles.status} accessibilityLabel={`Camera: ${streaming.status.text}`}>
        Camera: {streaming.status.text}
      </Text>

      <Pressable
        style={[styles.talk, styles[`talk_${assistant.phase}`]]}
        onPress={assistant.onTalkPress}
        accessibilityRole="button"
        accessibilityLabel={TALK_LABEL[assistant.phase]}
      >
        <Text style={styles.talkText}>{TALK_LABEL[assistant.phase]}</Text>
      </Pressable>

      <View style={styles.row}>
        <Pressable
          style={styles.small}
          onPress={running ? streaming.stop : streaming.start}
          accessibilityRole="button"
          accessibilityLabel={running ? 'Stop camera' : 'Start camera'}
        >
          <Text style={styles.smallText}>{running ? 'Stop camera' : 'Start camera'}</Text>
        </Pressable>
        <Pressable
          style={styles.small}
          onPress={onOpenSettings}
          disabled={running}
          accessibilityRole="button"
          accessibilityState={{ disabled: running }}
        >
          <Text style={[styles.smallText, running && styles.disabledText]}>Settings</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 20,
    paddingTop: 64,
  },
  status: {
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 16,
  },
  // The Talk button takes all the free height: easy to hit without looking.
  talk: {
    flex: 1,
    minHeight: 220,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  talk_idle: { backgroundColor: '#000' },
  talk_listening: { backgroundColor: '#0b5394' },
  talk_thinking: { backgroundColor: '#555' },
  talk_speaking: { backgroundColor: '#1e6b34' },
  talkText: {
    color: '#fff',
    fontSize: 56,
    fontWeight: 'bold',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  small: {
    flexGrow: 1,
    minHeight: 56,
    padding: 14,
    margin: 4,
    borderWidth: 2,
    borderColor: '#000',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallText: {
    fontSize: 20,
    fontWeight: '600',
  },
  disabledText: {
    color: '#767676',
  },
});
