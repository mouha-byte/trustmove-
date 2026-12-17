import React from 'react';
import { Image, View } from 'react-native';

export function Logo({ size = 72 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.16,
        backgroundColor: '#FFFFFF',
        overflow: 'hidden',
      }}
    >
      <Image
        source={require('../../assets/logo.jpeg')}
        resizeMode="contain"
        style={{ width: size, height: size }}
      />
    </View>
  );
}
