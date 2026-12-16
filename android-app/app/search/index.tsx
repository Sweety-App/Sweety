import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { PopularTopicsSection } from '@/screens/search-entry/PopularTopicsSection';
import { SearchInputHero } from '@/screens/search-entry/SearchInputHero';
import { validateSearchQuery } from '@/types/api';

export default function SearchScreen() {
  const router = useRouter();
  const { recentSearches, addRecentSearch, clearRecentSearches } = useSession();
  const [query, setQuery] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const navigateWithQuery = (raw: string) => {
    const validation = validateSearchQuery(raw);
    if (!validation.ok) {
      setValidationError(validation.message);
      return;
    }
    setValidationError(null);
    void addRecentSearch(validation.query);
    router.push({ pathname: '/search/results', params: { q: validation.query } });
  };

  return (
    <StudioBackdrop>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <SearchInputHero
            query={query}
            validationError={validationError}
            onChangeQuery={(value) => {
              setQuery(value);
              if (validationError) setValidationError(null);
            }}
            onClearQuery={() => {
              setQuery('');
              setValidationError(null);
            }}
            onSubmit={() => navigateWithQuery(query)}
            onBack={() =>
              router.canGoBack() ? router.back() : router.replace('/(tabs)/discover')
            }
          />

          <PopularTopicsSection
            recentSearches={recentSearches}
            onSelectSearchTerm={(term) => {
              setQuery(term);
              navigateWithQuery(term);
            }}
            onClearRecentSearches={() => void clearRecentSearches()}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
});
