import React from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import i18n from '../i18n';

interface Props {
  children: React.ReactNode;
}
interface State {
  error: Error | null;
}

/**
 * Top-level safety net: catches render/lifecycle errors anywhere below and
 * shows a localized recovery screen instead of a blank/white screen. Uses raw
 * RN primitives (no theme/i18n hooks) so it still renders if a provider throws.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (__DEV__) console.error('[ErrorBoundary]', error, info);
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14, backgroundColor: '#0B1220' }}
      >
        <Text style={{ fontSize: 18, fontWeight: '800', color: '#E5E7EB', textAlign: 'center' }}>
          {i18n.t('errors.boundaryTitle')}
        </Text>
        <Text style={{ fontSize: 13.5, color: '#9CA3AF', textAlign: 'center' }}>
          {i18n.t('errors.boundaryText')}
        </Text>
        {__DEV__ && !!error?.message && (
          <Text style={{ fontSize: 11.5, color: '#6B7280', textAlign: 'center' }}>{error.message}</Text>
        )}
        <Pressable
          onPress={this.reset}
          accessibilityRole="button"
          style={{ marginTop: 8, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 14, backgroundColor: '#2563EB' }}
        >
          <Text style={{ fontSize: 14, fontWeight: '700', color: '#FFFFFF' }}>{i18n.t('common.retry')}</Text>
        </Pressable>
      </ScrollView>
    );
  }
}