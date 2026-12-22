import { useRouter } from 'expo-router';
import { setPreference, usePreferences } from '../../src/ui/data';
import { goBackOr } from '../../src/ui/goBackOr';
import { LanguageListScreen } from '../../src/ui/LanguageListScreen';
import { CONTENT_LANGUAGES } from '../../src/ui/languages';

export default function LearningLanguageScreen() {
  const router = useRouter();
  const preferences = usePreferences();
  return (
    <LanguageListScreen
      titleKey="onboarding.step.learning"
      options={CONTENT_LANGUAGES}
      selectedCode={preferences.learningLocale}
      onSelect={(code) => {
        setPreference('learningLocale', code);
        goBackOr(router, '/settings');
      }}
    />
  );
}
