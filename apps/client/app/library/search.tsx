import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { space } from '@sotto/core/theme';
import { useT } from '../../src/i18n/useT';
import { BackLink } from '../../src/ui/BackLink';
import { BookTile } from '../../src/ui/BookTile';
import { Cover } from '../../src/ui/Cover';
import { useLibrary, type LibraryBook } from '../../src/ui/data';
import { EmptyState } from '../../src/ui/EmptyState';
import { fonts } from '../../src/ui/fonts';
import { Rail } from '../../src/ui/Rail';
import { SearchField } from '../../src/ui/SearchField';
import { Shell, useLayoutMetrics } from '../../src/ui/Shell';
import { Text } from '../../src/ui/Text';
import { useTheme } from '../../src/ui/theme';
import { webCursor } from '../../src/ui/tokens';

function ResultRow({ book, onPress }: { book: LibraryBook; onPress: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${book.title}, ${book.author}`}
      style={[styles.resultRow, webCursor]}
    >
      <Cover
        book={book}
        width={56}
        height={84}
        cutout
        cutoutSize={3}
        accessibilityLabel={book.title}
      />
      <View style={styles.resultText}>
        <Text role="ui" size={15} style={styles.resultTitle} numberOfLines={1}>
          {book.title}
        </Text>
        <Text role="caption" numberOfLines={1}>
          {book.author}
        </Text>
      </View>
      <Text role="caption" color="ink2">
        {book.level}
      </Text>
    </Pressable>
  );
}

export default function LibrarySearchScreen() {
  const t = useT();
  const router = useRouter();
  const library = useLibrary();
  const { isDesktop, sectionGap } = useLayoutMetrics();
  const [query, setQuery] = useState('');
  const results = library.search(query);
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const openBook = (book: LibraryBook) => router.push(`/book/${book.id}`);

  return (
    <Shell>
      <BackLink />
      <SearchField
        value={query}
        onChange={setQuery}
        autoFocus
        style={isDesktop ? styles.fieldDesktop : styles.field}
      />

      {results.length === 0 ? (
        <View style={{ gap: sectionGap }}>
          <EmptyState
            title={t('library.noResults', { query: query.trim() })}
            body={t('library.noResultsHint')}
            action={{ title: t('library.clearSearch'), onPress: () => setQuery('') }}
          />
          <Rail
            title={t('home.rail.recommendedPlain')}
            books={library.recommended.length > 0 ? library.recommended : library.books}
            onPressBook={openBook}
          />
        </View>
      ) : isDesktop ? (
        // Run 8 PLAN decision 1 retired DESKTOP.md's column tiers with the
        // shelf, but search results are a set, not a rail — they wrap at
        // the tile's own 120px width with the shelf's 24px gap.
        <View style={styles.grid}>
          {results.map((book) => (
            <BookTile key={book.id} book={book} onPress={openBook} />
          ))}
        </View>
      ) : (
        <View>
          {results.map((book) => (
            <ResultRow key={book.id} book={book} onPress={() => openBook(book)} />
          ))}
        </View>
      )}
    </Shell>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    field: {
      marginTop: space.lg,
      marginBottom: space.xl,
    },
    // DESKTOP.md §3: 480px wide, left-aligned under the title (not stretched
    // to the content region's full width).
    fieldDesktop: {
      marginTop: space.lg,
      marginBottom: space.xl,
      width: 480,
      alignSelf: 'flex-start',
    },
    resultRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.hairline,
      minHeight: space.tapTarget,
    },
    resultText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    resultTitle: {
      fontFamily: fonts.interMedium,
    },
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: 24,
      rowGap: space.xxl,
    },
  });
}
