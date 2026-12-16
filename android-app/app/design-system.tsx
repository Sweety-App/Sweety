import React, { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { DesignSystemShowcaseScreen } from '@/screens/design-system/DesignSystemShowcaseScreen';

export default function DesignSystemRoute() {
  const router = useRouter();
  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;

  useEffect(() => {
    if (!isDev) {
      router.replace('/');
    }
  }, [isDev, router]);

  if (!isDev) {
    return null;
  }

  return <DesignSystemShowcaseScreen />;
}
