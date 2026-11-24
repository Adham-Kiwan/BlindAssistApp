// The last question and answer on screen, for sighted testers and helpers (P7-T07). The blind user
// has already heard it; VoiceOver can still read the text by swiping. The evidence picture is
// hidden from VoiceOver: a picture of the street means nothing read aloud as "image".
import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

/**
 * @param {{ last: import('./useAssistant').LastExchange | null,
 *           text: typeof import('./labels').LABELS.en }} props
 */
export default function AnswerCard({ last, text }) {
  // Which picture failed to load. Kept per address, so the next answer's picture gets a fresh try.
  const [failedUrl, setFailedUrl] = useState(/** @type {string | null} */ (null));
  if (!last) return null;

  const guardNote = last.guard ? text.guard[last.guard] : '';

  return (
    <View style={[styles.card, last.isError && styles.errorCard]}>
      {last.question ? (
        <Text style={styles.small}>
          {text.youAsked}: {last.question}
        </Text>
      ) : null}
      <Text style={styles.answer}>
        {last.isError ? `${text.noAnswer}: ` : ''}
        {last.answer}
      </Text>
      {guardNote ? <Text style={styles.small}>{guardNote}</Text> : null}

      {last.evidenceUrl ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {failedUrl === last.evidenceUrl ? (
            // Retention may already have deleted the frame (D-024): say so instead of a blank box.
            <Text style={styles.small}>{text.frameExpired}</Text>
          ) : (
            <Image
              source={{ uri: last.evidenceUrl }}
              style={styles.thumb}
              resizeMode="contain"
              onError={() => setFailedUrl(last.evidenceUrl)}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 2,
    borderColor: '#000',
    borderRadius: 12,
    padding: 14,
    margin: 4,
    marginBottom: 8,
  },
  errorCard: {
    borderColor: '#b00020',
  },
  small: {
    fontSize: 16,
    color: '#333',
    marginBottom: 6,
  },
  answer: {
    fontSize: 22,
    fontWeight: '600',
    marginBottom: 6,
  },
  // The API's thumbnails are 320 px wide JPEGs (storage/thumbnail.js); phone frames are portrait.
  thumb: {
    width: '100%',
    height: 160,
    backgroundColor: '#eee',
    borderRadius: 8,
  },
});
