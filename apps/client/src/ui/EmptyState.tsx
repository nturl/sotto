/**
 * EmptyState — what a screen says when it has nothing to show: a heading, a
 * line on what to do about it, and the button that does it. Left-aligned on
 * the canvas like every other screen's text, never a lone caption floating
 * in the middle.
 */
import { StyleSheet, View } from 'react-native';
import { space } from '@sotto/core/theme';
import { Button } from './Button';
import { Text } from './Text';

type Action = { title: string; onPress: () => void };

export function EmptyState({
  title,
  body,
  action,
  secondary,
}: {
  title: string;
  body?: string;
  action?: Action;
  secondary?: Action;
}) {
  return (
    <View style={styles.wrap}>
      <View style={styles.text} accessibilityLiveRegion="polite">
        <Text role="heading">{title}</Text>
        {body ? (
          <Text role="ui" size={15} color="ink2">
            {body}
          </Text>
        ) : null}
      </View>
      {action || secondary ? (
        <View style={styles.actions}>
          {action ? <Button {...action} style={styles.button} /> : null}
          {secondary ? <Button variant="secondary" {...secondary} style={styles.button} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    maxWidth: 480,
    gap: space.xl,
    paddingVertical: space.lg,
  },
  text: {
    gap: space.sm,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.md,
  },
  button: {
    alignSelf: 'flex-start',
  },
});
