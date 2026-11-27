// The app's main screen (P7-T01, D-069): one huge button for the sighted helper, the camera status
// above it, the last answer and the setup buttons below. Replaces StreamScreen (P4-T05). There is
// still no camera preview: the user is blind and drawing it costs battery.
//
// The big button: a tap on Start begins a hands-free session (camera + listening); during the
// session a tap only speaks a hint, and a 2-second long-press stops it, so the blind user holding
// the phone cannot end it by accident.
//
// VoiceOver and large text (P7-T06): every control has a label and a hint in the chosen language;
// camera changes are announced; text follows the iPhone's text size, with a cap only on the giant
// button word; the lower part scrolls, so nothing is cut off at the largest sizes.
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
// Long enough that a hand holding the phone does not trigger it, short enough for the helper.
const STOP_PRESS_MS = 2000;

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
  const assistant = useAssistant({ settings, lang, streaming });
  const text = LABELS[lang];
  const cameraState = cameraStateOf(streaming.status.text);

  // Tell VoiceOver users when the camera goes on or is lost — but not over an answer.
  const announcedRef = useRef(cameraState);
  useEffect(() => {
    if (cameraState === announcedRef.current || !ANNOUNCED_STATES.includes(cameraState)) return;
    announcedRef.current = cameraState;
    if (assistant.phase === 'off' || assistant.phase === 'waiting') {
      AccessibilityInfo.announceForAccessibility(`${text.camera} ${text.cameraState[cameraState]}`);
    }
  }, [cameraState, assistant.phase, text]);

  function toggleLanguage() {
    const next = lang === 'en' ? 'fr' : 'en';
    setLang(next);
    saveLanguage(next);
  }

  const running = assistant.running;

  return (
    <View style={styles.container}>
      <Text style={styles.status} maxFontSizeMultiplier={2}>
        {text.camera}: {text.cameraState[cameraState]}
      </Text>

      <Pressable
        style={[styles.big, styles[`big_${assistant.phase}`]]}
        onPress={running ? assistant.hint : assistant.start}
        onLongPress={running ? assistant.stop : undefined}
        delayLongPress={STOP_PRESS_MS}
        accessibilityRole="button"
        accessibilityLabel={text.button[assistant.phase]}
        accessibilityHint={running ? text.runningHint : text.startHint}
        accessibilityState={{ busy: assistant.phase === 'thinking' }}
      >
        {/* Already 56 pt: a bigger system text size would push it out of the button. */}
        <Text
          style={styles.bigText}
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {text.button[assistant.phase]}
        </Text>
        {assistant.phase === 'waiting' ? (
          <Text style={styles.bigSub} maxFontSizeMultiplier={1.5}>
            {text.buttonSub}
          </Text>
        ) : null}
      </Pressable>

      <ScrollView style={styles.lower} contentContainerStyle={styles.lowerContent}>
        <AnswerCard last={assistant.last} text={text} />
        {/* The helper's visible Stop (user request): one tap ends the session. Shown only during a
            session; the 2-second long-press on the big button stays as a second way. */}
        {running ? (
          <Pressable
            style={[styles.small, styles.stop]}
            onPress={assistant.stop}
            accessibilityRole="button"
            accessibilityLabel={text.stop}
            accessibilityHint={text.stopHint}
          >
            <Text style={[styles.smallText, styles.stopText]}>{text.stop}</Text>
          </Pressable>
        ) : null}
        {/* Setup is the helper's job, before Start: both buttons are off during a session. */}
        <View style={styles.row}>
          <Pressable
            style={styles.small}
            onPress={toggleLanguage}
            disabled={running}
            accessibilityRole="button"
            accessibilityLabel={text.languageLabel}
            accessibilityHint={running ? text.settingsHint : text.languageHint}
            accessibilityState={{ disabled: running }}
          >
            <Text style={[styles.smallText, running && styles.disabledText]}>{text.language}</Text>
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
  // The big button takes all the free height: easy to hit without looking.
  big: {
    flex: 1,
    minHeight: 220,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  big_off: { backgroundColor: '#000' },
  big_waiting: { backgroundColor: '#0b5394' },
  big_thinking: { backgroundColor: '#555' },
  big_speaking: { backgroundColor: '#1e6b34' },
  bigText: {
    color: '#fff',
    fontSize: 56,
    fontWeight: 'bold',
  },
  bigSub: {
    color: '#fff',
    fontSize: 24,
    marginTop: 12,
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
  stop: {
    backgroundColor: '#b00020',
    borderColor: '#b00020',
  },
  stopText: {
    color: '#fff',
  },
  disabledText: {
    color: '#595959', // 7:1 on white, still readable when disabled
  },
});
