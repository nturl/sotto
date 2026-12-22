/**
 * SearchField — mockup `.search`: surface-2, radius 10, glyph + input. Used
 * by Library's inline field and the search screen. The focus ring goes
 * around the whole field (`dataSet.field`, see Shell's FocusOutlineStyle);
 * on the bare input it drew a second box inside the first.
 */
import { useMemo } from 'react';
import { Pressable, StyleSheet, TextInput, View, type ViewStyle } from 'react-native';
import { radius, space } from '@sotto/core/theme';
import { useT } from '../i18n/useT';
import { fonts } from './fonts';
import { CloseGlyph, SearchGlyph } from './Glyphs';
import { useTheme } from './theme';
import { webCursor } from './tokens';

export function SearchField({
  value,
  onChange,
  autoFocus,
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  style?: ViewStyle;
}) {
  const t = useT();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <View
      // @ts-expect-error -- web-only prop; RN Web forwards it, native ignores unknown props.
      dataSet={{ field: 'true' }}
      style={[styles.field, style]}
    >
      <SearchGlyph size={16} color={colors.ink2} />
      <TextInput
        value={value}
        onChangeText={onChange}
        autoFocus={autoFocus}
        placeholder={t('library.searchPlaceholder')}
        placeholderTextColor={colors.ink2}
        accessibilityLabel={t('library.a11y.search')}
        style={styles.input}
      />
      {value ? (
        <Pressable
          onPress={() => onChange('')}
          accessibilityRole="button"
          accessibilityLabel={t('library.clearSearch')}
          style={[styles.clear, webCursor]}
        >
          <CloseGlyph size={16} color={colors.ink2} />
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    field: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      backgroundColor: colors.surface2,
      borderRadius: radius.md,
      paddingLeft: space.md,
      minHeight: space.tapTarget,
    },
    input: {
      flex: 1,
      minWidth: 0,
      minHeight: space.tapTarget,
      // 16px, not 15: iOS Safari zooms the page when a smaller field is focused.
      fontFamily: fonts.interRegular,
      fontSize: 16,
      color: colors.ink,
      padding: 0,
    },
    clear: {
      width: space.tapTarget,
      height: space.tapTarget,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}
