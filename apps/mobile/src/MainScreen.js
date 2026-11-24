// The app's main screen (P7-T01, D-066): one huge Talk button, with the camera status above it and
// the small controls below. Replaces StreamScreen (P4-T05). There is still no camera preview: the
// user is blind and drawing it costs battery.
//
// VoiceOver and large text (P7-T06): every control has a label and a hint in the chosen language;
// camera changes are announced; text follows the iPhone's text size, with a cap only on the giant
// Talk word; the lower part scrolls, so nothing is cut off at the largest sizes.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import AnswerCard from './AnswerCard';
import { prepareAudio } from './cues';
import { cameraStateOf, LABELS } from './labels';
import { loadLanguage, saveLanguage } from './settings';
import { useAssistant } from './useAssistant';
import { useStreaming } from './useStreaming';

// Camera states worth interrupting the user for. "connecting" and each retry are not.
const ANNOUNCED_STATES = ['live', 'reconnecting', 'stopped', 'error'];

/**
 * @param {{ settings: import('./settings').Settings, onOpenSettings: () => void }} props
 */
export default function MainScreen({ settings, onOpenSettings }) {
  const streaming = useStreaming(settings);
  const [lang, setLang] = useState(/** @type {'en' | 'fr'} */ ('en'));
  useEffect(() => {
    loadLanguage().then(setLang);
    prepareAudio();
  }, []);
  const assistant = useAssistant({ settings, lang, ensureStreaming: streaming.start });
  const running = streaming.status.running;
  const text = LABELS[lang];
  const cameraState = cameraStateOf(streaming.status.text);

  // Tell VoiceOver users when the camera goes on or is lost — but not while they are asking or
  // hearing an answer (the microphone would hear it, or it would talk over the answer).
  const announcedRef = useRef(cameraState);
  useEffect(() => {
    if (cameraState === announcedRef.current || !ANNOUNCED_STATES.includes(cameraState)) return;
    announcedRef.current = cameraState;
    if (assistant.phase === 'idle') {
      AccessibilityInfo.announceForAccessibility(`${text.camera} ${text.cameraState[cameraState]}`);
    }
  }, [cameraState, assistant.phase, text]);

  function toggleLanguage() {
    const next = lang === 'en' ? 'fr' : 'en';
    setLang(next);
    saveLanguage(next);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.status} maxFontSizeMultiplier={2}>
        {text.camera}: {text.cameraState[cameraState]}
      </Text>

      <Pressable
        style={[styles.talk, styles[`talk_${assistant.phase}`]]}
        onPress={assistant.onTalkPress}
        accessibilityRole="button"
        accessibilityLabel={text.talk[assistant.phase]}
        accessibilityHint={assistant.phase === 'speaking' ? text.speakingHint : text.talkHint}
        accessibilityState={{ busy: assistant.phase === 'thinking' }}
      >
        {/* Already 56 pt: a bigger system text size would push it out of the button. */}
        <Text
          style={styles.talkText}
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {text.talk[assistant.phase]}
        </Text>
      </Pressable>

      <ScrollView style={styles.lower} contentContainerStyle={styles.lowerContent}>
        <AnswerCard last={assistant.last} text={text} />
        <View style={styles.row}>
          <Pressable
            style={styles.small}
            onPress={toggleLanguage}
            accessibilityRole="button"
            accessibilityLabel={text.languageLabel}
            accessibilityHint={text.languageHint}
          >
            <Text style={styles.smallText}>{text.language}</Text>
          </Pressable>
          <Pressable
            style={styles.small}
            onPress={running ? streaming.stop : streaming.start}
            accessibilityRole="button"
          >
            <Text style={styles.smallText}>{running ? text.stopCamera : text.startCamera}</Text>
          </Pressable>
          <Pressable
            style={styles.small}
            onPress={onOpenSettings}
            disabled={running}
            accessibilityRole="button"
            accessibilityState={{ disabled: running }}
            accessibilityHint={running ? text.settingsHint : undefined}
          >
            <Text style={[styles.smallText, running && styles.disabledText]}>{text.settings}</Text>
          </Pressable>
        </View>
      </ScrollView>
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
    paddingHorizontal: 16,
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
  // The lower part never takes more than 45 % of the screen; with big text it scrolls.
  lower: {
    flexGrow: 0,
    maxHeight: '45%',
    marginTop: 16,
  },
  lowerContent: {
    paddingBottom: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  small: {
    flexGrow: 1,
    minHeight: 56, // above Apple's 44 pt minimum touch target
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
    color: '#595959', // 7:1 on white, still readable when disabled
  },
});
