import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { SafeAreaView, StyleSheet, useColorScheme } from 'react-native';
import { NearbyStationsScreen } from './src/screens/NearbyStationsScreen';
import { getTheme } from './src/theme/colors';

export default function App() {
  const isDark = useColorScheme() === 'dark';
  const theme = getTheme(isDark);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <NearbyStationsScreen />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
