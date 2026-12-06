export interface AppTheme {
  isDark: boolean;
  background: string;
  surface: string;
  surfaceSecondary: string;
  text: string;
  textSecondary: string;
  border: string;
  primary: string;
  primaryText: string;
  chipBg: string;
  chipActiveBg: string;
  chipText: string;
  chipActiveText: string;
  dangerBg: string;
  dangerText: string;
}

export function getTheme(isDark: boolean): AppTheme {
  if (isDark) {
    return {
      isDark: true,
      background: '#0F172A',
      surface: '#1E293B',
      surfaceSecondary: '#334155',
      text: '#F8FAFC',
      textSecondary: '#94A3B8',
      border: '#334155',
      primary: '#3B82F6',
      primaryText: '#FFFFFF',
      chipBg: '#1E293B',
      chipActiveBg: '#3B82F6',
      chipText: '#CBD5E1',
      chipActiveText: '#FFFFFF',
      dangerBg: '#450A0A',
      dangerText: '#FCA5A5',
    };
  }

  return {
    isDark: false,
    background: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceSecondary: '#F1F5F9',
    text: '#0F172A',
    textSecondary: '#64748B',
    border: '#E2E8F0',
    primary: '#2563EB',
    primaryText: '#FFFFFF',
    chipBg: '#FFFFFF',
    chipActiveBg: '#2563EB',
    chipText: '#334155',
    chipActiveText: '#FFFFFF',
    dangerBg: '#FEE2E2',
    dangerText: '#991B1B',
  };
}
