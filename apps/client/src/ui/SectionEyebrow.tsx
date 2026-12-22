/**
 * SectionEyebrow — mono label, 11px, uppercase, tracking 0.08em, ink-2
 * (ink-3 measures 2.61:1 on canvas, too faint for text this small).
 */
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import { Text } from './Text';

export function SectionEyebrow({
  children,
  style,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text role="mono" color="ink2" style={[styles.eyebrow, style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  eyebrow: {
    textTransform: 'uppercase',
  },
});
